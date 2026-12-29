import {
  type Asset,
  type SwapDraft,
  type SwapReceipt,
  type SwapTerms,
  formatAmount,
  precisionOf,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

export interface ExchangeEntry {
  readonly source: Asset;
  readonly destination: Asset;
  readonly amount: string;
  readonly side: "source" | "destination";
}

type Standing = "current" | "lapsed" | "renewing" | "confirming";

export type ConcludedState = Exclude<
  SwapReceipt["state"],
  { readonly _tag: "SwapPending" }
>;

export type ExchangeStep = Data.TaggedEnum<{
  Entering: {
    readonly entry: ExchangeEntry;
    readonly problem: Option.Option<string>;
  };
  Quoting: { readonly entry: ExchangeEntry; readonly renewing: boolean };
  Reviewed: {
    readonly entry: ExchangeEntry;
    readonly draft: SwapDraft;
    readonly standing: Standing;
    readonly renewed: boolean;
    readonly problem: Option.Option<string>;
  };
  Following: {
    readonly entry: ExchangeEntry;
    readonly route: SwapTerms["route"];
  };
  Stalled: {
    readonly entry: ExchangeEntry;
    readonly route: SwapTerms["route"];
    readonly message: string;
  };
  Concluded: {
    readonly entry: ExchangeEntry;
    readonly terms: Option.Option<SwapTerms>;
    readonly state: ConcludedState;
  };
}>;

export const ExchangeStep = Data.taggedEnum<ExchangeStep>();

export type ExchangeAnswer = Data.TaggedEnum<{
  Drafted: { readonly draft: SwapDraft };
  Outdated: {};
  Kept: { readonly problem: string };
  Declined: { readonly problem: string };
  Unresolved: { readonly message: string };
  Resolved: {
    readonly terms: Option.Option<SwapTerms>;
    readonly state: ConcludedState;
  };
}>;

export const ExchangeAnswer = Data.taggedEnum<ExchangeAnswer>();

export type ExchangeEvent = Data.TaggedEnum<{
  Edited: { readonly entry: ExchangeEntry };
  QuoteStarted: {};
  Lapsed: { readonly draft: SwapDraft };
  ConfirmStarted: {};
  Signed: { readonly route: SwapTerms["route"] };
  FollowStarted: {};
  Answered: { readonly answer: ExchangeAnswer };
}>;

export const ExchangeEvent = Data.taggedEnum<ExchangeEvent>();

type Reviewed = Data.TaggedEnum.Value<ExchangeStep, "Reviewed">;

const renewing = (reviewed: Reviewed) =>
  ExchangeStep.Reviewed({
    ...reviewed,
    standing: "renewing",
    problem: Option.none(),
  });

const reviewing = (
  step: ExchangeStep,
  change: (reviewed: Reviewed) => ExchangeStep,
) => (Predicate.isTagged(step, "Reviewed") ? change(step) : step);

export const entryOfTerms = ({
  source,
  destination,
  input,
  netOutput,
  sendMax,
}: SwapTerms): ExchangeEntry => ({
  source,
  destination,
  side: sendMax === undefined ? "source" : "destination",
  amount:
    sendMax === undefined
      ? formatAmount(input, precisionOf(source))
      : formatAmount(netOutput, precisionOf(destination)),
});

const answered = (step: ExchangeStep, answer: ExchangeAnswer): ExchangeStep =>
  Match.valueTags(answer, {
    Drafted: ({ draft }) =>
      ExchangeStep.Reviewed({
        entry: step.entry,
        draft,
        standing: "current",
        renewed:
          Predicate.isTagged(step, "Reviewed") ||
          (Predicate.isTagged(step, "Quoting") && step.renewing),
        problem: Option.none(),
      }),
    Outdated: () =>
      Predicate.isTagged(step, "Reviewed")
        ? renewing(step)
        : ExchangeStep.Quoting({ entry: step.entry, renewing: true }),
    Kept: ({ problem }) =>
      reviewing(step, (reviewed) =>
        ExchangeStep.Reviewed({
          ...reviewed,
          standing:
            reviewed.standing === "confirming" ? "current" : reviewed.standing,
          problem: Option.some(problem),
        }),
      ),
    Declined: ({ problem }) =>
      ExchangeStep.Entering({
        entry: step.entry,
        problem: Option.some(problem),
      }),
    Unresolved: ({ message }) =>
      Predicate.isTagged(step, "Following")
        ? ExchangeStep.Stalled({ ...step, message })
        : ExchangeStep.Entering({
            entry: step.entry,
            problem: Option.some(message),
          }),
    Resolved: ({ terms, state }) =>
      ExchangeStep.Concluded({
        entry: Option.match(terms, {
          onNone: () => step.entry,
          onSome: entryOfTerms,
        }),
        terms,
        state,
      }),
  });

export const reduceExchange = (
  step: ExchangeStep,
  event: ExchangeEvent,
): ExchangeStep =>
  Match.valueTags(event, {
    Edited: ({ entry }) =>
      ExchangeStep.Entering({ entry, problem: Option.none() }),
    QuoteStarted: () =>
      Predicate.isTagged(step, "Reviewed")
        ? renewing(step)
        : ExchangeStep.Quoting({ entry: step.entry, renewing: false }),
    Lapsed: ({ draft }) =>
      reviewing(step, (reviewed) =>
        reviewed.draft === draft && reviewed.standing === "current"
          ? ExchangeStep.Reviewed({ ...reviewed, standing: "lapsed" })
          : reviewed,
      ),
    ConfirmStarted: () =>
      reviewing(step, (reviewed) =>
        reviewed.standing === "current"
          ? ExchangeStep.Reviewed({
              ...reviewed,
              standing: "confirming",
              problem: Option.none(),
            })
          : reviewed,
      ),
    Signed: ({ route }) => ExchangeStep.Following({ entry: step.entry, route }),
    FollowStarted: () =>
      Predicate.isTagged(step, "Stalled")
        ? ExchangeStep.Following({ entry: step.entry, route: step.route })
        : step,
    Answered: ({ answer }) => answered(step, answer),
  });
