import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import type {
  Approval,
  AssetDraft,
  AssetOrder,
  SigningRequest,
  WalletPort,
  WalletUnavailable,
} from "../contract";
import type {
  CorruptDeviceWallet,
  KeyStoreUnavailable,
  PublicDeviceWallet,
  SealedDevice,
} from "./key-store";
import {
  DraftRejected,
  NoWallet,
  type ReclaimOutcome,
  UnsupportedDevice,
} from "./outcomes";
import { type DraftTiming, draftTiming } from "./payment-reviews";
import { type ClaimIssue, claimTurns } from "./claim-turns";
import {
  type ApprovalWithheld,
  Reserved,
  approveReviewed,
  signWithKey,
  signWithPhrase,
} from "./reviewed-approval";

export interface ClaimReviews {
  readonly state: Ref.Ref<ClaimIssue>;
  readonly device: SealedDevice | undefined;
}

export interface ShownClaim {
  readonly order: AssetOrder;
  readonly draft: AssetDraft;
  readonly redrafted: boolean;
}

export interface ClaimKind<T, V extends ShownClaim & T> {
  readonly reviewOf: (
    wallet: PublicDeviceWallet,
    order: AssetOrder,
    draft: AssetDraft,
    redrafted: boolean,
    target: T,
  ) => Option.Option<{ readonly maxTime: number; readonly review: V }>;
  readonly json: (review: V) => string;
  readonly fromJson: (json: string) => V;
  readonly concluded: (
    order: AssetOrder,
    outcome: ReclaimOutcome | V,
  ) => Effect.Effect<void, KeyStoreUnavailable>;
}

export const claimStanding = <T, V extends ShownClaim & T>(
  kind: ClaimKind<T, V>,
  wallet: PublicDeviceWallet,
  shown: V,
  nowMillis: number,
): DraftTiming => {
  const derived = kind.reviewOf(
    wallet,
    shown.order,
    shown.draft,
    shown.redrafted,
    shown,
  );

  return Option.isNone(derived) ||
    kind.json(derived.value.review) !== kind.json(shown)
    ? "stale"
    : draftTiming(derived.value.maxTime, shown.draft.request, nowMillis);
};

export type Signer = (request: SigningRequest) => Approval;

export function reviewedClaims<T, V extends ShownClaim & T>(
  port: WalletPort,
  reviews: ClaimReviews,
  kind: ClaimKind<T, V>,
) {
  type Outcome = ReclaimOutcome | V;

  const standingNow = (wallet: PublicDeviceWallet, shown: V) =>
    Effect.map(DateTime.now, (now) =>
      claimStanding(kind, wallet, shown, DateTime.toEpochMillis(now)),
    );

  const turns = claimTurns<
    AssetOrder,
    AssetDraft,
    ReclaimOutcome,
    V,
    KeyStoreUnavailable
  >(reviews.state, {
    submit: port.manage,
    isDraft: (step): step is AssetDraft =>
      Predicate.isTagged(step, "AssetDraft"),
    isPending: Predicate.isTagged("AssetPending"),
    json: kind.json,
    concluded: kind.concluded,
  });

  const presenter = (
    wallet: PublicDeviceWallet,
    order: AssetOrder,
    target: T,
  ) => ({
    reviewOf: (draft: AssetDraft, redrafted: boolean) =>
      kind.reviewOf(wallet, order, draft, redrafted, target),
    standingNow: (shown: V) => standingNow(wallet, shown),
  });

  const review = (wallet: PublicDeviceWallet, order: AssetOrder, target: T) =>
    turns.review(order, presenter(wallet, order, target));

  const redraft = (snapshot: string, wallet: PublicDeviceWallet, shown: V) =>
    turns.redraft(snapshot, shown, presenter(wallet, shown.order, shown));

  const confirm = Effect.fn("Device.confirmClaim")(function* (
    shown: V,
    sign?: Signer,
  ): Effect.fn.Return<
    Outcome | ApprovalWithheld | UnsupportedDevice,
    WalletUnavailable | KeyStoreUnavailable | CorruptDeviceWallet
  > {
    const { device } = reviews;

    if (device === undefined) return new UnsupportedDevice();

    const { issued: snapshot } = yield* Ref.get(reviews.state);

    if (Option.isNone(snapshot) || snapshot.value !== kind.json(shown))
      return new DraftRejected();

    const presented = kind.fromJson(snapshot.value);

    const issuedHere = Effect.map(Ref.get(reviews.state), (current) =>
      Option.contains(current.issued, snapshot.value),
    );

    const sealed = yield* device.store.readSealed();

    if (Option.isNone(sealed)) return new NoWallet();

    const record = sealed.value;
    const observed = record.public;
    let released = false;

    if ((yield* standingNow(observed, presented)) === "expiring")
      return yield* redraft(snapshot.value, observed, presented);

    const approved = yield* approveReviewed<
      SigningRequest,
      Approval,
      PublicDeviceWallet,
      never,
      Outcome,
      never,
      WalletUnavailable | KeyStoreUnavailable
    >(device, {
      record,
      request: presented.draft.request,
      sign: sign === undefined ? signWithPhrase : signWithKey(sign),
      holds: (wallet) =>
        Effect.zipWith(
          standingNow(wallet, presented),
          issuedHere,
          (standing, current) => current && standing === "current",
        ),
      reserve: (wallet) =>
        Effect.succeed(new Reserved({ reservation: wallet })),
      unreserve: () => Effect.void,
      release: (approval, reservation) =>
        Effect.gen(function* () {
          if ((yield* standingNow(reservation, presented)) !== "current")
            return new DraftRejected();

          if (!(yield* turns.consume(snapshot.value)))
            return new DraftRejected();

          released = true;

          return yield* turns.release(presented.order, approval);
        }),
    });

    if (!released && Predicate.isTagged(approved, "DraftRejected")) {
      const latest = yield* device.store.readPublic();

      return Option.isSome(latest) &&
        (yield* standingNow(latest.value, presented)) === "expiring"
        ? yield* redraft(snapshot.value, latest.value, presented)
        : approved;
    }

    return approved;
  });

  return { review, confirm };
}
