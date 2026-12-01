import {
  Asset,
  type CheckedRecipient,
  PaymentLinkFunding,
  type PaymentMemo,
  UnclaimedFundsId,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import {
  TransferView,
  assessedTransfer,
  memoOf,
} from "./operations/assess-transfer.server";
import { BoundWallet } from "./operations/bound-wallet.server";
import { heldAsset, holding, unitsOf } from "./operations/holding.server";
import {
  Refusal,
  assessmentRefusalOf,
  refused,
  unavailable,
} from "./operations/refusal.server";
import { RiskFlag, amountRisks } from "./operations/risks.server";
import {
  heldAmountInput,
  transferInput,
} from "./operations/transfer-input.server";
import { decimalOf } from "./operations/views.server";
import { UserInputs } from "./user-inputs.server";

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
    ...transferInput,
    memo: Schema.optional(Schema.String),
  }),
  success: TransferView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet, UserInputs],
});

export const ProposePaymentLink = Tool.make("propose_payment_link", {
  description:
    "Prepare a payment link for the user to review on their device. Anyone who opens the link can receive the money. It moves no money.",
  parameters: Schema.Struct(heldAmountInput),
  success: PaymentLinkProposal,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

export const ProposeTakeBack = Tool.make("propose_take_back", {
  description:
    "Prepare taking back one of the user's open payment links. Use a link id from payment_links. It moves no money.",
  parameters: Schema.Struct({ link: UnclaimedFundsId }),
  success: TakeBackProposal,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

export const proposalToolNames = [
  ProposeTransfer.name,
  ProposePaymentLink.name,
  ProposeTakeBack.name,
];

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

export const proposeTransfer = Effect.fn("AgentTools.proposeTransfer")(
  function* (params: typeof ProposeTransfer.parametersSchema.Type) {
    return yield* assessedTransfer(params, (to) => typedMemo(to, params.memo));
  },
);

export const proposePaymentLink = Effect.fn("AgentTools.proposePaymentLink")(
  function* (params: typeof ProposePaymentLink.parametersSchema.Type) {
    const wallet = yield* BoundWallet;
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
    const wallet = yield* BoundWallet;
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
