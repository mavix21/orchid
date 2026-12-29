import { useEffect, useEffectEvent, useReducer } from "react";
import type {
  DollarPrices,
  SwapBalance,
  SwapDraft,
  SwapIntent,
  SwapTerms,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { OrchidPending } from "@/components/orchid-pending";
import { useWalletTask } from "@/send/use-wallet-task";
import { swapEffects } from "@/wallet/swaps";
import { m } from "@/paraglide/messages";

import { readConfirm, readFollow, readReview } from "./exchange-answers";
import { ExchangeEntryScreen } from "./exchange-entry";
import {
  ExchangeConcluded,
  ExchangeFollowing,
  ExchangeStalled,
} from "./exchange-progress";
import { ExchangeReviewScreen } from "./exchange-review";
import {
  type ExchangeEntry,
  ExchangeEvent,
  ExchangeStep,
  reduceExchange,
} from "./exchange-step";

const intentOf = ({
  source,
  destination,
  input,
  netOutput,
  sendMax,
}: SwapTerms): SwapIntent =>
  sendMax === undefined
    ? { source, destination, input }
    : { source, destination, receive: netOutput };

type Route = SwapTerms["route"];

export function ExchangeFlow({
  initial,
  unresolved,
  balances,
  prices,
  unfunded,
}: {
  initial: ExchangeEntry;
  unresolved: Option.Option<Route>;
  balances: Option.Option<ReadonlyArray<SwapBalance>>;
  prices: DollarPrices;
  unfunded: React.ReactNode;
}) {
  const task = useWalletTask();

  const [step, send] = useReducer(reduceExchange, undefined, () =>
    Option.match(unresolved, {
      onNone: () =>
        ExchangeStep.Entering({ entry: initial, problem: Option.none() }),
      onSome: (route) => ExchangeStep.Following({ entry: initial, route }),
    }),
  );

  const quote = (intent: SwapIntent) =>
    task.run(swapEffects.review(intent), (answer) =>
      send(ExchangeEvent.Answered({ answer: readReview(answer) })),
    );

  const review = (intent: SwapIntent) => {
    send(ExchangeEvent.QuoteStarted());
    quote(intent);
  };

  const follow = (route: Route) =>
    task.run(swapEffects.follow(route), (found) =>
      send(ExchangeEvent.Answered({ answer: readFollow(found) })),
    );

  const resume = useEffectEvent(() => {
    if (Predicate.isTagged(step, "Following")) follow(step.route);
  });

  useEffect(resume, []);

  const confirm = (draft: SwapDraft) => {
    const { terms } = draft;

    const following = (route: Route) =>
      Effect.sync(() => send(ExchangeEvent.Signed({ route })));

    send(ExchangeEvent.ConfirmStarted());
    task.run(swapEffects.confirm(draft, following), (found) => {
      const answer = readConfirm(found);

      send(ExchangeEvent.Answered({ answer }));

      if (Predicate.isTagged(answer, "Outdated")) quote(intentOf(terms));
    });
  };

  const edit = (entry: ExchangeEntry) => {
    task.stop();
    send(ExchangeEvent.Edited({ entry }));
  };

  const entering = (
    entry: ExchangeEntry,
    problem: Option.Option<string>,
    quoting: boolean,
  ) =>
    Option.match(balances, {
      onNone: () => unfunded,
      onSome: (held) => (
        <ExchangeEntryScreen
          entry={entry}
          problem={problem}
          quoting={quoting}
          balances={held}
          prices={prices}
          onEdit={edit}
          onReview={review}
        />
      ),
    });

  return Match.valueTags(step, {
    Entering: ({ entry, problem }) => entering(entry, problem, false),
    Quoting: ({ entry, renewing }) =>
      renewing ? (
        <OrchidPending title={m.exchange_quoting()} />
      ) : (
        entering(entry, Option.none(), true)
      ),
    Reviewed: ({ entry, draft, standing, renewed, problem }) => (
      <ExchangeReviewScreen
        key={draft.terms.route}
        draft={draft}
        standing={standing}
        renewed={renewed}
        problem={problem}
        onLapse={() => send(ExchangeEvent.Lapsed({ draft }))}
        onConfirm={() => confirm(draft)}
        onRefresh={() => review(intentOf(draft.terms))}
        onEdit={() => edit(entry)}
      />
    ),
    Following: ({ entry }) => <ExchangeFollowing entry={entry} />,
    Stalled: ({ entry, route, message }) => (
      <ExchangeStalled
        entry={entry}
        message={message}
        onCheck={() => {
          send(ExchangeEvent.FollowStarted());
          follow(route);
        }}
      />
    ),
    Concluded: ({ entry, terms, state }) => (
      <ExchangeConcluded
        entry={entry}
        terms={terms}
        state={state}
        onRetry={() =>
          Option.match(terms, {
            onNone: () => edit(entry),
            onSome: (previous) => review(intentOf(previous)),
          })
        }
      />
    ),
  });
}
