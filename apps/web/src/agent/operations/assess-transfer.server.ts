import {
  type ActivityCursor,
  type ActivityEntry,
  Asset,
  type AssetId,
  type CheckedRecipient,
  LinkRecipient,
  PaymentMemo,
  TransferIntent,
} from "@workspace/wallet";
import type { AgentWallet } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import { BoundWallet } from "./bound-wallet.server";
import { heldAsset, holding, unitsOf } from "./holding.server";
import {
  RecipientView,
  recipientOf,
  recipientViewOf,
} from "./recipient-view.server";
import {
  Refusal,
  assessmentRefusalOf,
  refused,
  unavailable,
} from "./refusal.server";
import {
  RiskFlag,
  amountRisks,
  memoRisks,
  paidCounterpartsOf,
  recipientRisks,
} from "./risks.server";
import { transferInput } from "./transfer-input.server";
import { decimalOf } from "./views.server";

const activityPagesRead = 5;

export const TransferView = Schema.Struct({
  recipient: RecipientView,
  asset: Asset,
  amount: Schema.String,
  memo: Schema.optional(PaymentMemo),
  risks: Schema.Array(RiskFlag),
});

export const AssessTransfer = Tool.make("assess_transfer", {
  description:
    "Check whether a payment to an @username or an address could be made: who would receive it, whether an exchange needs a memo, and its risk flags. It prepares nothing and moves no money.",
  parameters: Schema.Struct({
    ...transferInput,
    memo: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  }),
  success: TransferView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

const placeholderMemos = new Set(["", "null", "none", "undefined", "nil"]);

export const statedMemo = (memo: string | undefined) =>
  Option.fromUndefinedOr(memo).pipe(
    Option.filter((text) => !placeholderMemos.has(text.trim().toLowerCase())),
  );

export const memoOf = (text: string) =>
  Schema.decodeOption(PaymentMemo)({ type: "text", value: text });

const recentEntries = (
  wallet: AgentWallet,
  before: ActivityCursor | undefined,
  pagesLeft: number,
): Effect.Effect<ReadonlyArray<ActivityEntry>, Refusal> =>
  wallet.activity(before).pipe(
    unavailable,
    Effect.flatMap((step) => {
      if (!Predicate.isTagged(step, "ActivityPage")) return Effect.succeed([]);

      if (step.next === undefined || pagesLeft <= 1)
        return Effect.succeed(step.entries);

      return Effect.map(
        recentEntries(wallet, step.next, pagesLeft - 1),
        (older) => [...step.entries, ...older],
      );
    }),
  );

interface TransferAsked {
  readonly recipient: string;
  readonly asset: AssetId;
  readonly amount: string;
}

export const assessedTransfer = <R>(
  params: TransferAsked,
  memoFor: (
    to: CheckedRecipient,
  ) => Effect.Effect<Option.Option<PaymentMemo>, Refusal, R>,
) =>
  Effect.gen(function* () {
    const wallet = yield* BoundWallet;
    const held = yield* holding;
    const balance = yield* heldAsset(held, params.asset);
    const amount = yield* unitsOf(balance.asset, params.amount);
    const to = recipientOf(params.recipient);

    if (Option.isNone(to)) return yield* refused("invalid_address");

    const memo = yield* memoFor(to.value);

    const step = yield* wallet
      .assess(
        new TransferIntent({
          to: to.value,
          asset: balance.asset,
          amount,
          memo: Option.getOrUndefined(memo),
        }),
      )
      .pipe(unavailable);

    const assessed = yield* Match.value(step).pipe(
      Match.tag("TransferAssessment", (found) => Effect.succeed(found)),
      Match.orElse((refusal) => Effect.fail(assessmentRefusalOf(refusal))),
    );

    const found = assessed.recipient;

    if (found instanceof LinkRecipient)
      return yield* refused("invalid_address");

    const paid = paidCounterpartsOf(
      yield* recentEntries(wallet, undefined, activityPagesRead),
    );

    return TransferView.make({
      recipient: recipientViewOf(
        found,
        assessed.memoRequired,
        assessed.exchange,
      ),
      asset: balance.asset,
      amount: decimalOf(balance.asset, amount),
      ...Option.match(memo, {
        onNone: () => ({}),
        onSome: (typed) => ({ memo: typed }),
      }),
      risks: [
        ...recipientRisks(found, paid),
        ...memoRisks(assessed.memoRequired),
        ...amountRisks(amount, balance.amount),
      ],
    });
  });

export const assessTransfer = Effect.fn("AgentTools.assessTransfer")(function* (
  params: typeof AssessTransfer.parametersSchema.Type,
) {
  return yield* assessedTransfer(params, () =>
    Option.match(statedMemo(params.memo), {
      onNone: () => Effect.succeedNone,
      onSome: (text) =>
        Effect.fromOption(memoOf(text)).pipe(
          Effect.map(Option.some),
          Effect.mapError(() => refused("memo_invalid")),
        ),
    }),
  );
});
