import {
  type ActivityCursor,
  type ActivityEntry,
  Amount,
  Asset,
  AssetId,
  Balance,
  type CheckedRecipient,
  type Holding,
  LinkRecipient,
  PaymentLinkFunding,
  PaymentMemo,
  Profile,
  TransferIntent,
  UnclaimedFundsId,
  baseAsset,
  parseAmount,
  precisionOf,
} from "@workspace/wallet";
import type { AgentWallet } from "@workspace/wallet/server";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import { RecipientView, recipientOf } from "./agent-read-tools.server";
import { Refusal, assessmentRefusalOf, refused } from "./agent-refusal.server";
import {
  RiskFlag,
  amountRisks,
  memoRisks,
  paidCounterpartsOf,
  recipientRisks,
} from "./agent-risks.server";
import { decimalOf } from "./agent-views.server";
import { SessionWallet } from "./session-wallet.server";
import { UserInputs } from "./user-inputs.server";

const activityPagesRead = 5;

export const DecimalAmount = Schema.String.check(
  Schema.isPattern(/^[0-9]+(\.[0-9]{1,7})?$/u),
).annotate({ description: "A decimal amount such as 5 or 12.50" });

const AssetParameter = AssetId.annotate({
  description: "The asset id from wallet_overview or choose_asset",
});

export const TransferView = Schema.Struct({
  recipient: RecipientView,
  asset: Asset,
  amount: Schema.String,
  memo: Schema.optional(PaymentMemo),
  risks: Schema.Array(RiskFlag),
});

export const PaymentLinkProposal = Schema.Struct({
  asset: Asset,
  amount: Schema.String,
  risks: Schema.Array(RiskFlag),
});

export const TakeBackProposal = Schema.Struct({
  link: UnclaimedFundsId,
  asset: Asset,
  amount: Schema.String,
  createdAt: Schema.String,
});

export const ProposeTransfer = Tool.make("propose_transfer", {
  description:
    "Prepare a payment to an @username or an address for the user to review on their device. It moves no money. Pass a memo only when the user typed it in ask_memo for this same address.",
  parameters: Schema.Struct({
    recipient: Schema.String,
    asset: AssetParameter,
    amount: DecimalAmount,
    memo: Schema.optional(Schema.String),
  }),
  success: TransferView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [SessionWallet, UserInputs],
});

export const AssessTransfer = Tool.make("assess_transfer", {
  description:
    "Check whether a payment to an @username or an address could be made: who would receive it, whether an exchange needs a memo, and its risk flags. It prepares nothing and moves no money.",
  parameters: Schema.Struct({
    recipient: Schema.String.check(Schema.isMaxLength(128)),
    asset: AssetParameter,
    amount: DecimalAmount,
    memo: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  }),
  success: TransferView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [SessionWallet],
});

export const ProposePaymentLink = Tool.make("propose_payment_link", {
  description:
    "Prepare a payment link for the user to review on their device. Anyone who opens the link can receive the money. It moves no money.",
  parameters: Schema.Struct({ asset: AssetParameter, amount: DecimalAmount }),
  success: PaymentLinkProposal,
  failure: Refusal,
  failureMode: "return",
  dependencies: [SessionWallet],
});

export const ProposeTakeBack = Tool.make("propose_take_back", {
  description:
    "Prepare taking back one of the user's open payment links. Use a link id from payment_links. It moves no money.",
  parameters: Schema.Struct({ link: UnclaimedFundsId }),
  success: TakeBackProposal,
  failure: Refusal,
  failureMode: "return",
  dependencies: [SessionWallet],
});

const unavailable = Effect.mapError(() => refused("wallet_unavailable"));

const holding = Effect.gen(function* () {
  const wallet = yield* SessionWallet;
  const overview = yield* wallet.overview.pipe(unavailable);

  return yield* Match.value(overview).pipe(
    Match.tag("Holding", (held) => Effect.succeed(held)),
    Match.orElse(() => Effect.fail(refused("wallet_not_ready"))),
  );
});

const heldAsset = (held: Holding, id: AssetId) => {
  const balance = held.balances.find((candidate) => candidate.asset.id === id);

  if (balance !== undefined) return Effect.succeed(balance);

  return id === baseAsset.id
    ? Effect.succeed(
        new Balance({
          asset: baseAsset,
          amount: Schema.decodeSync(Amount)("0"),
        }),
      )
    : Effect.fail(refused("asset_not_held"));
};

const unitsOf = (asset: Asset, amount: string) =>
  Option.match(parseAmount(amount, precisionOf(asset)), {
    onNone: () => Effect.fail(refused("amount_invalid")),
    onSome: Effect.succeed,
  });

const placeholderMemos = new Set(["", "null", "none", "undefined", "nil"]);

const statedMemo = (memo: string | undefined) =>
  Option.fromUndefinedOr(memo).pipe(
    Option.filter((text) => !placeholderMemos.has(text.trim().toLowerCase())),
  );

const memoOf = (text: string) =>
  Schema.decodeOption(PaymentMemo)({ type: "text", value: text });

const typedMemo = Effect.fn("AgentTools.typedMemo")(function* (
  to: CheckedRecipient,
  memo: string | undefined,
) {
  if (memo === undefined) return Option.none<PaymentMemo>();

  const inputs = yield* UserInputs;

  if (
    !Predicate.isTagged(to, "Address") ||
    !(yield* inputs.takeMemo({ destination: to.value, value: memo }))
  )
    return yield* refused("memo_not_from_user");

  return Option.some(
    yield* Effect.fromOption(memoOf(memo)).pipe(
      Effect.mapError(() => refused("memo_invalid")),
    ),
  );
});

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

const assessedTransfer = <R>(
  params: TransferAsked,
  memoFor: (
    to: CheckedRecipient,
  ) => Effect.Effect<Option.Option<PaymentMemo>, Refusal, R>,
) =>
  Effect.gen(function* () {
    const wallet = yield* SessionWallet;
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
      recipient:
        found instanceof Profile
          ? RecipientView.members[0].make({
              username: found.username,
              address: found.address,
            })
          : RecipientView.members[1].make({
              address: found.address,
              ...Option.match(assessed.exchange, {
                onNone: () => ({}),
                onSome: (exchange) => ({ exchange }),
              }),
              memoRequired: assessed.memoRequired,
            }),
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

export const proposeTransfer = Effect.fn("AgentTools.proposeTransfer")(
  function* (params: typeof ProposeTransfer.parametersSchema.Type) {
    return yield* assessedTransfer(params, (to) => typedMemo(to, params.memo));
  },
);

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

export const proposePaymentLink = Effect.fn("AgentTools.proposePaymentLink")(
  function* (params: typeof ProposePaymentLink.parametersSchema.Type) {
    const wallet = yield* SessionWallet;
    const held = yield* holding;
    const balance = yield* heldAsset(held, params.asset);
    const amount = yield* unitsOf(balance.asset, params.amount);

    const step = yield* wallet
      .assessPaymentLink(
        new PaymentLinkFunding({ asset: balance.asset, amount }),
      )
      .pipe(unavailable);

    return yield* Match.value(step).pipe(
      Match.tag("PaymentLinkAssessment", () =>
        Effect.succeed(
          PaymentLinkProposal.make({
            asset: balance.asset,
            amount: decimalOf(balance.asset, amount),
            risks: amountRisks(amount, balance.amount),
          }),
        ),
      ),
      Match.orElse((refusal) => Effect.fail(assessmentRefusalOf(refusal))),
    );
  },
);

export const proposeTakeBack = Effect.fn("AgentTools.proposeTakeBack")(
  function* (params: typeof ProposeTakeBack.parametersSchema.Type) {
    const wallet = yield* SessionWallet;
    const step = yield* wallet.paymentLinks.pipe(unavailable);

    const open = Match.value(step).pipe(
      Match.tag("OpenPaymentLinks", (links) => links.links),
      Match.orElse(() => []),
    );

    const link = open.find(
      (candidate) => candidate.unclaimedFunds === params.link,
    );

    if (link === undefined) return yield* refused("link_not_found");

    return TakeBackProposal.make({
      link: link.unclaimedFunds,
      asset: link.asset,
      amount: decimalOf(link.asset, link.amount),
      createdAt: DateTime.formatIso(link.createdAt),
    });
  },
);
