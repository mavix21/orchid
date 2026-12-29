import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import {
  type AccountAddress,
  type Approval,
  type DraftSwapStep,
  type SwapDraft,
  type SwapFundsStep,
  type SwapOrder,
  SwapReceipt,
  type SwapPort,
  type SwapReceiptStep,
  type SwapStep,
  type SwapTerms,
  type WalletUnavailable,
  sameAsset,
} from "../contract";
import { networkSetting as network } from "../contract/network-profile";
import type { KeyStore, SealedDevice } from "./key-store";
import { DraftRejected, NoWallet, UnsupportedDevice } from "./outcomes";
import { loadFromServer } from "./reaching";
import { type ApprovalWithheld, Signature } from "./reviewed-approval";
import { settle } from "./settle";
import type { SwapReview } from "./swap";

type DeviceRefusal = NoWallet | UnsupportedDevice | WalletUnavailable;

export type SwapIntent = Pick<SwapOrder, "source" | "destination" | "input">;

export type SwapFundsOutcome = SwapFundsStep | DeviceRefusal;

export type ReviewSwapOutcome = DraftSwapStep | DraftRejected | DeviceRefusal;

export type FollowSwapOutcome = SwapReceiptStep | DeviceRefusal;

export type ConfirmSwapOutcome =
  | SwapReceipt
  | Exclude<
      SwapStep,
      { readonly _tag: "SwapPending" | "SwapSettled" | "SwapFailed" }
    >
  | ApprovalWithheld
  | DeviceRefusal;

export interface SwapEffects {
  funds(): Effect.Effect<SwapFundsOutcome>;
  review(intent: SwapIntent): Effect.Effect<ReviewSwapOutcome>;
  confirm(
    shown: SwapDraft,
    onSigned: Effect.Effect<void>,
  ): Effect.Effect<ConfirmSwapOutcome>;
  follow(route: SwapTerms["route"]): Effect.Effect<FollowSwapOutcome>;
}

const answersIntent = (
  { terms }: SwapDraft,
  { wallet, source, destination, input }: SwapOrder,
) =>
  terms.wallet === wallet &&
  terms.network === network &&
  terms.input === input &&
  sameAsset(terms.source, source) &&
  sameAsset(terms.destination, destination);

const reviewOf = ({
  terms,
  currentSequence,
  request,
}: SwapDraft): SwapReview => ({
  terms,
  currentSequence,
  envelope: request.envelope,
});

const isPending = (step: SwapReceiptStep) =>
  Predicate.isTagged(step, "SwapReceipt") &&
  Predicate.isTagged(step.state, "SwapPending");

const following = { schedule: Schedule.spaced("3 seconds"), times: 30 };

export function makeSwapEffects(
  port: SwapPort,
  keyStore: KeyStore,
  device: SealedDevice,
): SwapEffects {
  let issued = Option.none<SwapDraft>();

  const asHolder = <A, E>(
    ask: (wallet: AccountAddress) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const saved = yield* keyStore.readPublic();

      if (Option.isNone(saved)) return new NoWallet();

      return yield* ask(saved.value.address);
    });

  const follow = (wallet: AccountAddress, route: SwapTerms["route"]) =>
    port
      .swapReceipt(wallet, route)
      .pipe(Effect.repeat({ ...following, while: isPending }));

  const review = (intent: SwapIntent) =>
    asHolder((wallet) =>
      Effect.gen(function* () {
        issued = Option.none();

        const order: SwapOrder = { ...intent, wallet, network };
        const step = yield* port.draftSwap(order);

        if (!Predicate.isTagged(step, "SwapDraft")) return step;

        if (!answersIntent(step, order)) return new DraftRejected();

        issued = Option.some(step);

        return step;
      }),
    );

  const submit = (terms: SwapTerms, signature: Signature<Approval>) =>
    port.swap(terms, Option.some(signature.approval)).pipe(
      Effect.matchEffect({
        onFailure: () => follow(terms.wallet, terms.route),
        onSuccess: (
          step,
        ): Effect.Effect<ConfirmSwapOutcome, WalletUnavailable> =>
          Predicate.isTagged(step, "SwapPending")
            ? follow(terms.wallet, terms.route)
            : Predicate.isTagged(step, "SwapSettled") ||
                Predicate.isTagged(step, "SwapFailed")
              ? Effect.succeed(SwapReceipt.make({ terms, state: step }))
              : Effect.succeed(step),
      }),
    );

  const confirm = (shown: SwapDraft, onSigned: Effect.Effect<void>) =>
    Effect.gen(function* () {
      const { approveSwap } = yield* loadFromServer(() => import("./swap"));

      const signature = yield* approveSwap(device, reviewOf(shown), () =>
        Option.getOrUndefined(Option.map(issued, reviewOf)),
      );

      if (!(signature instanceof Signature)) return signature;

      yield* onSigned;

      return yield* submit(shown.terms, signature);
    }).pipe(
      Effect.catchTag("CorruptDeviceWallet", (damaged) =>
        Effect.succeed(damaged),
      ),
    );

  return {
    funds: () => settle(asHolder((wallet) => port.swapFunds(wallet))),
    review: (intent) => settle(review(intent)),
    confirm: (shown, onSigned) => settle(confirm(shown, onSigned)),
    follow: (route) => settle(asHolder((wallet) => follow(wallet, route))),
  };
}
