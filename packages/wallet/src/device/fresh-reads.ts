import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import type {
  AccountAddress,
  PaymentRequestPort,
  RequestPaymentsPort,
  SwapPort,
  SwapReceiptStep,
  WalletPort,
  WalletUnavailable,
} from "../contract";

export interface WalletPorts {
  readonly wallet: WalletPort;
  readonly requests: PaymentRequestPort & RequestPaymentsPort;
  readonly swaps: SwapPort;
}

const isConcluded = (step: SwapReceiptStep) =>
  Predicate.isTagged(step, "SwapReceipt") &&
  !Predicate.isTagged(step.state, "SwapPending");

const keptWhile =
  (window: Duration.Input, kept: string) =>
  <A, E>(exit: Exit.Exit<A, E>) =>
    Exit.isSuccess(exit) && Predicate.isTagged(exit.value, kept)
      ? window
      : Duration.zero;

export const freshReads = (ports: WalletPorts, window: Duration.Input) =>
  Effect.gen(function* () {
    const { wallet, requests, swaps } = ports;

    const overviews = yield* Cache.makeWith(
      (address: AccountAddress) => wallet.overview(address),
      { capacity: 1, timeToLive: keptWhile(window, "Holding") },
    );

    const activities = yield* Cache.makeWith(
      (address: AccountAddress) => requests.activity(address),
      { capacity: 1, timeToLive: keptWhile(window, "RequestActivityPage") },
    );

    const expire = Effect.all(
      [Cache.invalidateAll(overviews), Cache.invalidateAll(activities)],
      { discard: true },
    );

    const watched = <A>(call: Effect.Effect<A, WalletUnavailable>) =>
      Effect.tapError(call, (failure) =>
        Predicate.isTagged(failure, "SessionRequired") ? expire : Effect.void,
      );

    const changing = <A>(change: Effect.Effect<A, WalletUnavailable>) =>
      Effect.ensuring(change, expire);

    const fresh: WalletPorts = {
      wallet: {
        overview: (address) => watched(Cache.get(overviews, address)),
        paymentLinks: (address) => watched(wallet.paymentLinks(address)),
        paymentLink: (link) => watched(wallet.paymentLink(link)),
        quotePayout: (link, currency) =>
          watched(wallet.quotePayout(link, currency)),
        payout: (id) => watched(wallet.payout(id)),
        restoreChallenge: () => watched(wallet.restoreChallenge()),
        enrollmentChallenge: (claim, humanCheck) =>
          watched(wallet.enrollmentChallenge(claim, humanCheck)),
        sessionChallenge: () => watched(wallet.sessionChallenge()),
        open: (claim, approval, humanCheck) =>
          changing(wallet.open(claim, approval, humanCheck)),
        transfer: (order, approval) =>
          changing(wallet.transfer(order, approval)),
        manage: (order, approval) => changing(wallet.manage(order, approval)),
        claimPaymentLink: (order, approval) =>
          changing(wallet.claimPaymentLink(order, approval)),
        resolvePaymentLink: (sender, receipt) =>
          changing(wallet.resolvePaymentLink(sender, receipt)),
        requestPayout: (order, approval) =>
          changing(wallet.requestPayout(order, approval)),
        enroll: (enrollment, approval) =>
          changing(wallet.enroll(enrollment, approval)),
        restore: (assertion) => changing(wallet.restore(assertion)),
        beginSession: (assertion) => changing(wallet.beginSession(assertion)),
      },
      requests: {
        activity: (address, before, movedLedger) =>
          before === undefined && movedLedger === undefined
            ? watched(Cache.get(activities, address))
            : watched(requests.activity(address, before, movedLedger)),
        read: (id) => watched(requests.read(id)),
        open: (address) => watched(requests.open(address)),
        create: (address, request) =>
          changing(requests.create(address, request)),
        cancel: (address, id) => changing(requests.cancel(address, id)),
        pay: (id, order, approval) =>
          changing(requests.pay(id, order, approval)),
      },
      swaps: {
        swapFunds: (address) => watched(swaps.swapFunds(address)),
        draftSwap: (order) => watched(swaps.draftSwap(order)),
        swap: (terms, approval) => changing(swaps.swap(terms, approval)),
        swapReceipt: (address, route) =>
          watched(swaps.swapReceipt(address, route)).pipe(
            Effect.tap((step) => (isConcluded(step) ? expire : Effect.void)),
          ),
      },
    };

    return { ...fresh, expire };
  });
