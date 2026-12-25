import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type { Approval, WalletUnavailable } from "../contract";
import { DraftRejected } from "./outcomes";
import type { DraftTiming } from "./payment-reviews";
import { pollSchedule } from "./polling";

export interface ClaimIssue {
  readonly ticket: number;
  readonly issued: Option.Option<string>;
}

interface ClaimTurn<Outcome> {
  readonly done: Option.Option<Outcome>;
  readonly pause: boolean;
}

interface ClaimPresenter<Draft, Review> {
  readonly reviewOf: (
    draft: Draft,
    redrafted: boolean,
  ) => Option.Option<{ readonly review: Review }>;
  readonly standingNow: (shown: Review) => Effect.Effect<DraftTiming>;
}

export const claimTurns = <
  Order,
  Draft,
  Step,
  Review extends { readonly order: Order; readonly redrafted: boolean },
  E = never,
>(
  state: Ref.Ref<ClaimIssue>,
  kind: {
    readonly submit: (
      order: Order,
      approval: Option.Option<Approval>,
    ) => Effect.Effect<Draft | Step, WalletUnavailable>;
    readonly isDraft: (step: Draft | Step) => step is Draft;
    readonly isPending: (outcome: Step | Review | DraftRejected) => boolean;
    readonly json: (review: Review) => string;
    readonly concluded: (
      order: Order,
      outcome: Step | Review | DraftRejected,
    ) => Effect.Effect<void, E>;
  },
) => {
  type Outcome = Step | Review | DraftRejected;

  type OnDraft = (draft: Draft) => Effect.Effect<Option.Option<Outcome>>;

  const advance = (
    order: Order,
    onDraft: OnDraft,
    released: Option.Option<Approval> = Option.none(),
  ): Effect.Effect<Outcome, WalletUnavailable | E> =>
    Effect.gen(function* () {
      let approval = released;

      const step: Effect.Effect<
        ClaimTurn<Outcome>,
        WalletUnavailable
      > = Effect.gen(function* () {
        const submitted = Option.isSome(approval);
        const response = yield* kind.submit(order, approval);

        approval = Option.none();

        return kind.isDraft(response)
          ? { done: yield* onDraft(response), pause: false }
          : {
              done: Option.some(response),
              pause: kind.isPending(response) && !submitted,
            };
      });

      const last = yield* Effect.repeat(step, {
        schedule: pollSchedule<ClaimTurn<Outcome>>(
          (turn) =>
            Option.isNone(turn.done) ||
            Option.exists(turn.done, kind.isPending),
          (turn) => turn.pause,
        ),
      });

      const outcome = Option.getOrElse(
        last.done,
        (): Outcome => new DraftRejected(),
      );

      yield* kind.concluded(order, outcome);

      return outcome;
    });

  const startPreflight = Ref.modify(state, (current) => [
    current.ticket + 1,
    { ticket: current.ticket + 1, issued: Option.none() },
  ]);

  const publish = (ticket: number, snapshot: string) =>
    Ref.modify(state, (current) =>
      current.ticket === ticket
        ? [true, { ticket, issued: Option.some(snapshot) }]
        : [false, current],
    );

  const consume = (snapshot: string) =>
    Ref.modify(state, (current) =>
      Option.contains(current.issued, snapshot)
        ? [true, { ticket: current.ticket, issued: Option.none() }]
        : [false, current],
    );

  const presenting = (
    presenter: ClaimPresenter<Draft, Review>,
    redrafted: boolean,
    ticket: number,
  ): OnDraft => {
    let refreshed = false;

    return (draft) =>
      Effect.gen(function* (): Effect.fn.Return<Option.Option<Outcome>> {
        const derived = presenter.reviewOf(draft, redrafted || refreshed);

        if (Option.isNone(derived)) return Option.some(new DraftRejected());

        const standing = yield* presenter.standingNow(derived.value.review);

        if (standing === "expiring" && !refreshed && !redrafted) {
          refreshed = true;

          return Option.none();
        }

        if (
          standing !== "current" ||
          !(yield* publish(ticket, kind.json(derived.value.review)))
        )
          return Option.some(new DraftRejected());

        return Option.some(derived.value.review);
      });
  };

  const review = Effect.fn("Device.reviewClaim")(function* (
    order: Order,
    presenter: ClaimPresenter<Draft, Review>,
  ) {
    const ticket = yield* startPreflight;

    return yield* advance(order, presenting(presenter, false, ticket));
  });

  const redraft = (
    snapshot: string,
    shown: Review,
    presenter: ClaimPresenter<Draft, Review>,
  ) =>
    Ref.modify(state, (current): [Option.Option<number>, ClaimIssue] =>
      Option.contains(current.issued, snapshot)
        ? [
            Option.some(current.ticket + 1),
            { ticket: current.ticket + 1, issued: Option.none() },
          ]
        : [Option.none(), current],
    ).pipe(
      Effect.flatMap((ticket): ReturnType<typeof advance> =>
        Option.isSome(ticket) && !shown.redrafted
          ? advance(shown.order, presenting(presenter, true, ticket.value))
          : Effect.succeed(new DraftRejected()),
      ),
    );

  const release = (order: Order, approval: Approval) =>
    advance(
      order,
      () => Effect.succeed(Option.some(new DraftRejected())),
      Option.some(approval),
    );

  return { review, redraft, consume, release };
};
