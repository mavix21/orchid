import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import {
  type AccountAddress,
  type Overview,
  type WalletPort,
} from "../contract";
import {
  type KeyStore,
  PublicDeviceWallet,
  type SealedDevice,
} from "./key-store";
import { NoWallet, SavedWallet, UnsupportedDevice } from "./outcomes";
import type { Passkeys } from "./passkeys";
import type { HeldLink } from "./payment-links";
import { loadFromServer } from "./reaching";
import type { ClaimIssue } from "./claim-turns";
import type { RestoreProgress } from "./restore";
import { deviceSession } from "./session";
import { networkOnly, settle } from "./settle";
import { freshReviews } from "./transfer-reviews";
import { directRoute } from "./transfer-route";
import type { WalletEffects } from "./client-interfaces";

export * from "./outcomes";

export type { WalletClient, WalletEffects } from "./client-interfaces";

export * from "./passkeys";

export { loadFromServer, unreachedServer } from "./reaching";

export { walletClientOf } from "./promise-client";

const freshClaimIssue = () =>
  Ref.makeUnsafe<ClaimIssue>({ ticket: 0, issued: Option.none() });

export function makeWalletEffects(
  port: WalletPort,
  store: KeyStore,
  passkeys: Passkeys,
  device?: SealedDevice,
): WalletEffects {
  const restoreProgress: RestoreProgress = {
    pending: Ref.makeUnsafe(Option.none()),
    lock: Semaphore.makeUnsafe(1),
  };

  const reviews = freshReviews(device);

  const heldLink = Ref.makeUnsafe(Option.none<HeldLink>());
  const issuedOpening = Ref.makeUnsafe(Option.none<string>());

  const reclaimIssue = freshClaimIssue();

  const receiveIssue = freshClaimIssue();

  const externalIssue = freshClaimIssue();

  const sending = loadFromServer(() => import("./sending")).pipe(
    Effect.map(({ sendTransfer }) =>
      sendTransfer(port, directRoute(port), store, reviews),
    ),
  );

  const links = loadFromServer(() => import("./payment-links")).pipe(
    Effect.map(({ devicePaymentLinks }) =>
      devicePaymentLinks(port, store, reviews, heldLink),
    ),
  );

  const reclaim = loadFromServer(() => import("./reclaim")).pipe(
    Effect.map(({ deviceReclaim }) =>
      deviceReclaim(port, store, { state: reclaimIssue, device }),
    ),
  );

  const reconcile = Effect.fn("Device.reconcile")(function* (
    address: AccountAddress,
    overview: Overview,
  ) {
    if (
      Predicate.isTagged(overview, "Holding") ||
      Predicate.isTagged(overview, "NeedsReopening")
    )
      yield* store.updatePublic((current) => {
        if (current.address !== address) return Option.none();

        const reserveSponsor =
          Predicate.isTagged(overview, "Holding") &&
          Option.isSome(overview.reserveSponsor) &&
          current.reserveSponsor === undefined
            ? overview.reserveSponsor.value
            : current.reserveSponsor;

        const username =
          overview.profile.address === current.address
            ? overview.profile.username
            : current.username;

        return reserveSponsor === current.reserveSponsor &&
          username === current.username
          ? Option.none()
          : Option.some(
              new PublicDeviceWallet({
                ...current,
                username,
                reserveSponsor,
              }),
            );
      });

    return overview;
  });

  const overview = Effect.fn("Device.overview")(function* () {
    const stored = yield* store.readPublic();

    if (Option.isNone(stored)) return new NoWallet();

    const { address } = stored.value;

    return yield* reconcile(address, yield* port.overview(address));
  });

  const receiving = loadFromServer(() => import("./link-receive")).pipe(
    Effect.map(({ deviceLinkReceive }) =>
      deviceLinkReceive(
        port,
        store,
        { state: receiveIssue, device },
        overview(),
      ),
    ),
  );

  const externalClaim = loadFromServer(
    () => import("./external-link-claim"),
  ).pipe(
    Effect.map(({ deviceExternalLinkClaim }) =>
      deviceExternalLinkClaim(port, externalIssue),
    ),
  );

  const payoutIssue = freshClaimIssue();

  const issuedPayout = Ref.makeUnsafe(Option.none<string>());

  const payouts = loadFromServer(() => import("./payouts")).pipe(
    Effect.map(({ devicePayouts }) =>
      devicePayouts(port, { claim: payoutIssue, issued: issuedPayout }),
    ),
  );

  const opening = loadFromServer(() => import("./opening")).pipe(
    Effect.map(({ deviceOpening }) =>
      deviceOpening(port, store, { issued: issuedOpening, device }),
    ),
  );

  const restore = Effect.fn("Device.restore")(function* () {
    if (device === undefined) return new UnsupportedDevice();

    const { deviceRestore } = yield* loadFromServer(() => import("./restore"));

    return yield* deviceRestore(
      port,
      passkeys,
      device,
      restoreProgress,
    ).restore();
  });

  const serializedRestore = () =>
    restoreProgress.lock.withPermits(1)(restore());

  const adoptOverview = Effect.fn("Device.adoptOverview")(function* (
    address: AccountAddress,
    prefetched: Overview,
  ) {
    const stored = yield* store.readPublic();

    if (Option.isNone(stored)) return new NoWallet();

    if (stored.value.address !== address) return yield* overview();

    return yield* reconcile(address, prefetched);
  });

  const saved = Effect.fn("Device.saved")(function* () {
    const stored = yield* store.readPublic();

    return Option.match(stored, {
      onNone: () => new NoWallet(),
      onSome: (wallet) =>
        new SavedWallet({
          username: wallet.username,
          openingApproved: wallet.reserveSponsor !== undefined,
        }),
    });
  });

  const session = deviceSession(port, device);

  return {
    saved: () =>
      saved().pipe(
        Effect.catchTag("KeyStoreUnavailable", () =>
          Effect.succeed(new UnsupportedDevice()),
        ),
      ),
    adoptOverview: (address, prefetched) =>
      settle(adoptOverview(address, prefetched)),
    overview: () => settle(overview()),
    sessionChallenge: () => networkOnly(session.challenge()),
    confirmSession: (challenge) =>
      settle(
        session
          .confirm(challenge)
          .pipe(Effect.catchTag("CorruptDeviceWallet", Effect.succeed)),
      ),
    reviewOpening: (usernameText) =>
      settle(
        opening.pipe(Effect.flatMap(({ review }) => review(usernameText))),
      ),
    confirmOpening: (shown) =>
      settle(opening.pipe(Effect.flatMap(({ confirm }) => confirm(shown)))),
    restore: () => settle(serializedRestore().pipe()),
    cancelRestore: () =>
      restoreProgress.lock.withPermits(1)(
        Ref.set(restoreProgress.pending, Option.none()),
      ),
    review: (intent) =>
      settle(sending.pipe(Effect.flatMap(({ review }) => review(intent)))),
    confirm: (shown) =>
      settle(sending.pipe(Effect.flatMap(({ confirm }) => confirm(shown)))),
    resume: (id) =>
      settle(sending.pipe(Effect.flatMap(({ resume }) => resume(id)))),
    reviewPaymentLink: (intent) =>
      settle(links.pipe(Effect.flatMap(({ review }) => review(intent)))),
    confirmPaymentLink: (shown) =>
      settle(links.pipe(Effect.flatMap(({ confirm }) => confirm(shown)))),
    paymentLinks: () =>
      settle(links.pipe(Effect.flatMap(({ paymentLinks }) => paymentLinks()))),
    resolvePaymentLink: () =>
      settle(
        links.pipe(
          Effect.flatMap(({ resolvePaymentLink }) => resolvePaymentLink()),
        ),
      ),
    revealPaymentLink: (target) =>
      settle(links.pipe(Effect.flatMap(({ reveal }) => reveal(target)))),
    reviewReclaim: (target) =>
      settle(reclaim.pipe(Effect.flatMap(({ review }) => review(target)))),
    confirmReclaim: (shown) =>
      settle(reclaim.pipe(Effect.flatMap(({ confirm }) => confirm(shown)))),
    paymentLink: (code) =>
      settle(
        loadFromServer(() => import("./payment-link-status")).pipe(
          Effect.flatMap(({ paymentLinkStatus }) =>
            paymentLinkStatus(port, code),
          ),
        ),
      ),
    reviewLinkReceive: (code) =>
      settle(receiving.pipe(Effect.flatMap(({ review }) => review(code)))),
    confirmLinkReceive: (shown, code) =>
      settle(
        receiving.pipe(Effect.flatMap(({ confirm }) => confirm(shown, code))),
      ),
    resumeLinkReceive: (shown) =>
      settle(receiving.pipe(Effect.flatMap(({ resume }) => resume(shown)))),
    reviewExternalLinkClaim: (code, intent) =>
      networkOnly(
        externalClaim.pipe(
          Effect.flatMap(({ review }) => review(code, intent)),
        ),
      ),
    confirmExternalLinkClaim: (shown, code) =>
      networkOnly(
        externalClaim.pipe(
          Effect.flatMap(({ confirm }) => confirm(shown, code)),
        ),
      ),
    resumeExternalLinkClaim: (shown) =>
      networkOnly(
        externalClaim.pipe(Effect.flatMap(({ resume }) => resume(shown))),
      ),
    quotePayout: (code, currency) =>
      networkOnly(
        payouts.pipe(Effect.flatMap(({ quote }) => quote(code, currency))),
      ),
    reviewPayout: (code, destination, quoted) =>
      networkOnly(
        payouts.pipe(
          Effect.flatMap(({ review }) => review(code, destination, quoted)),
        ),
      ),
    confirmPayout: (shown, code) =>
      networkOnly(
        payouts.pipe(Effect.flatMap(({ confirm }) => confirm(shown, code))),
      ),
    followPayout: (id) => networkOnly(port.payout(id)),
  };
}
