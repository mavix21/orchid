import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import type {
  AccountAddress,
  PaymentRequestPort,
  RequestPaymentsPort,
  WalletPort,
} from "../contract";

export interface WalletPorts {
  readonly wallet: WalletPort;
  readonly requests: PaymentRequestPort & RequestPaymentsPort;
}

const keptWhile =
  (window: Duration.Input, kept: string) =>
  <A, E>(exit: Exit.Exit<A, E>) =>
    Exit.isSuccess(exit) && Predicate.isTagged(exit.value, kept)
      ? window
      : Duration.zero;

export const freshReads = (ports: WalletPorts, window: Duration.Input) =>
  Effect.gen(function* () {
    const { wallet, requests } = ports;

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

    const changing = <A, E>(change: Effect.Effect<A, E>) =>
      Effect.ensuring(change, expire);

    const fresh: WalletPorts = {
      wallet: {
        overview: (address) => Cache.get(overviews, address),
        activity: (address, before) => wallet.activity(address, before),
        paymentLinks: (address) => wallet.paymentLinks(address),
        paymentLink: (link) => wallet.paymentLink(link),
        quotePayout: (link, currency) => wallet.quotePayout(link, currency),
        payout: (id) => wallet.payout(id),
        restoreChallenge: () => wallet.restoreChallenge(),
        enrollmentChallenge: (claim, humanCheck) =>
          wallet.enrollmentChallenge(claim, humanCheck),
        sessionChallenge: () => wallet.sessionChallenge(),
        open: (claim, approvals, humanCheck) =>
          changing(wallet.open(claim, approvals, humanCheck)),
        transfer: (order, approval) =>
          changing(wallet.transfer(order, approval)),
        manage: (order, approval) => changing(wallet.manage(order, approval)),
        claimPaymentLink: (order, approval) =>
          changing(wallet.claimPaymentLink(order, approval)),
        resolvePaymentLink: (sender, receipt) =>
          changing(wallet.resolvePaymentLink(sender, receipt)),
        requestPayout: (order, approval) =>
          changing(wallet.requestPayout(order, approval)),
        enroll: (enrollment, approvals) =>
          changing(wallet.enroll(enrollment, approvals)),
        restore: (assertion) => changing(wallet.restore(assertion)),
        beginSession: (assertion) => changing(wallet.beginSession(assertion)),
      },
      requests: {
        activity: (address, before) =>
          before === undefined
            ? Cache.get(activities, address)
            : requests.activity(address, before),
        read: (id) => requests.read(id),
        open: (address) => requests.open(address),
        create: (address, request) =>
          changing(requests.create(address, request)),
        cancel: (address, id) => changing(requests.cancel(address, id)),
        pay: (id, order, approval) =>
          changing(requests.pay(id, order, approval)),
      },
    };

    return fresh;
  });
