import { useState } from "react";
import {
  CheckIcon,
  ChevronLeftIcon,
  CircleOffIcon,
  FingerprintIcon,
  SproutIcon,
  TrendingUpIcon,
} from "lucide-react";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import {
  type ActivateSavingsOutcome,
  SavingsActivated,
  type SavingsActivationOutcome,
  WalletUnavailable,
  networkSetting,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { Screen, ScreenActions } from "@/components/screen";
import { TopNav } from "@/components/top-nav";
import { PiggyBank } from "@/savings/piggy-bank";
import { savingsEffects } from "@/savings/savings-client";
import { type SavingsRead, savingsRead } from "@/savings/savings-read";
import { type DeviceFailure, useWalletTask } from "@/send/use-wallet-task";
import {
  unavailableMessage,
  unavailableNotice,
  whenUnavailable,
} from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/savings")({
  ssr: false,
  preload: false,
  pendingMs: 0,
  pendingComponent: SavingsPending,
  loader: () => Effect.runPromise(savingsRead),
  component: SavingsScreen,
});

function SavingsFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.savings_title()}
        label={m.common_back()}
        icon={<ChevronLeftIcon absoluteStrokeWidth />}
        link={<Link to="/home" />}
      />
      {children}
    </Screen>
  );
}

function SavingsPending() {
  return (
    <SavingsFrame>
      <main
        aria-busy="true"
        aria-label={m.savings_checking()}
        className="flex flex-1 flex-col items-center justify-center gap-6 px-5 pt-4 pb-8"
      >
        <Skeleton variant="avatar" className="size-52" />
        <div className="flex w-full max-w-sm flex-col items-center gap-3">
          <Skeleton variant="avatar" className="h-7 w-60" />
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-14 w-full" />
        </div>
      </main>
      <ScreenActions>
        <Skeleton className="h-5 w-60" />
        <Skeleton variant="avatar" className="h-14 w-full" />
      </ScreenActions>
    </SavingsFrame>
  );
}

type Tone = "growing" | "paused";

function Hero({
  tone,
  icon,
  badges,
  title,
  children,
}: {
  tone: Tone;
  icon: React.ReactNode;
  badges: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-4">
      <span
        className={cn(
          "flex size-16 items-center justify-center rounded-full [&_svg]:size-8",
          tone === "growing"
            ? "bg-accent text-icon-accent"
            : "bg-muted text-icon-muted",
        )}
      >
        {icon}
      </span>
      <div className="flex flex-wrap gap-2">{badges}</div>
      <h1 className="font-display text-h1 text-balance">{title}</h1>
      {children}
    </div>
  );
}

function TestBadge() {
  return networkSetting === "testnet" ? (
    <Badge variant="neutral">{m.savings_test()}</Badge>
  ) : null;
}

function NotActivated({ action }: { action: React.ReactNode }) {
  return (
    <>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-5 pt-4 pb-8 text-center">
        <span className="flex size-52 items-center justify-center rounded-full bg-accent">
          <PiggyBank className="size-40" />
        </span>
        <div className="flex max-w-sm flex-col items-center gap-3">
          <p className="flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-label text-accent-foreground">
            <TrendingUpIcon absoluteStrokeWidth className="size-4 shrink-0" />
            {m.savings_hook()}
          </p>
          <h1 className="font-display text-h1 text-balance">
            {m.savings_intro_title()}
          </h1>
          <p className="text-body-lg text-pretty text-muted-foreground">
            {m.savings_intro_note()}
          </p>
        </div>
      </main>
      <ScreenActions>
        <p className="flex items-center gap-1.5 text-label text-muted-foreground">
          <FingerprintIcon absoluteStrokeWidth className="size-4 shrink-0" />
          {m.savings_approve_note()}
        </p>
        {action}
      </ScreenActions>
    </>
  );
}

function ComingSoon() {
  return (
    <p className="w-full rounded-lg bg-muted px-4 py-3 text-center text-label text-pretty">
      {m.savings_coming_soon()}
    </p>
  );
}

type ActivationStep = Data.TaggedEnum<{
  Ready: { readonly problem: Option.Option<string> };
  Activating: {};
  Waiting: { readonly notice: string };
  Checking: { readonly notice: string };
}>;

const ActivationStep = Data.taggedEnum<ActivationStep>();

const isUnavailable = Schema.is(WalletUnavailable);

const activationProblem = (
  answer: ActivateSavingsOutcome | SavingsActivationOutcome | DeviceFailure,
): Option.Option<string> => {
  if (isUnavailable(answer)) return Option.some(unavailableMessage(answer));

  return Match.value(answer).pipe(
    Match.tag("PasskeyCancelled", () => Option.none()),
    Match.orElse(() => Option.some(m.savings_activation_failed())),
  );
};

const waitingNotice = (
  answer: Exclude<SavingsActivationOutcome, SavingsActivated> | DeviceFailure,
) =>
  isUnavailable(answer)
    ? unavailableMessage(answer)
    : Match.valueTags(answer, {
        SavingsNotActivated: () => m.savings_activation_waiting(),
        NoWallet: () => m.session_no_wallet(),
        UnsupportedDevice: () => m.device_cannot_store_key(),
        DeviceFailure: () => m.link_device_failed(),
      });

function Activation({ onActivated }: { onActivated: () => void }) {
  const router = useRouter();
  const task = useWalletTask();

  const [step, setStep] = useState<ActivationStep>(
    ActivationStep.Ready({ problem: Option.none() }),
  );

  const showActivated = async () => {
    onActivated();
    await router.invalidate();
  };

  const activate = () => {
    setStep(ActivationStep.Activating());
    task.run(savingsEffects.activate(), (answer) => {
      if (answer instanceof SavingsActivated) return void showActivated();

      setStep(
        Predicate.isTagged(answer, "SavingsActivationPending")
          ? ActivationStep.Waiting({ notice: m.savings_activation_waiting() })
          : ActivationStep.Ready({ problem: activationProblem(answer) }),
      );
    });
  };

  const checkAgain = (notice: string) => {
    setStep(ActivationStep.Checking({ notice }));
    task.run(savingsEffects.activation(), (answer) => {
      if (answer instanceof SavingsActivated) return void showActivated();

      setStep(
        ActivationStep.Waiting({
          notice: waitingNotice(answer),
        }),
      );
    });
  };

  const waiting = (notice: string, checking: boolean) => (
    <>
      <p role="status" className="text-body text-pretty">
        {notice}
      </p>
      <Button
        className="w-full"
        data-testid="check-savings"
        disabled={checking}
        onClick={() => checkAgain(notice)}
      >
        {m.receive_check_again()}
      </Button>
    </>
  );

  return ActivationStep.$match(step, {
    Ready: ({ problem }) => (
      <>
        {Option.isSome(problem) ? (
          <p role="alert" className="text-body text-pretty text-destructive">
            {problem.value}
          </p>
        ) : null}
        <Button
          className="w-full"
          data-testid="activate-savings"
          onClick={activate}
        >
          {m.savings_activate()}
        </Button>
      </>
    ),
    Activating: () => (
      <Button className="w-full" data-testid="activate-savings" disabled>
        {m.savings_activating()}
      </Button>
    ),
    Waiting: ({ notice }) => waiting(notice, false),
    Checking: ({ notice }) => waiting(notice, true),
  });
}

function Activated() {
  return (
    <>
      <main className="flex flex-1 flex-col gap-8 px-5 pt-4 pb-8">
        <Hero
          tone="growing"
          icon={<SproutIcon absoluteStrokeWidth />}
          badges={<TestBadge />}
          title={m.savings_ready_title()}
        >
          <p className="text-body-lg text-pretty text-muted-foreground">
            {m.savings_ready_note()}
          </p>
        </Hero>
      </main>
      <ScreenActions>
        <Button
          className="w-full"
          nativeButton={false}
          render={<Link to="/home" />}
        >
          {m.common_back_home()}
        </Button>
      </ScreenActions>
    </>
  );
}

function Unavailable({
  note,
  retry,
  reassurance,
}: {
  note?: string;
  retry: boolean;
  reassurance: string;
}) {
  const router = useRouter();
  const [checking, setChecking] = useState(false);

  const checkAgain = async () => {
    setChecking(true);
    await router.invalidate();
    setChecking(false);
  };

  return (
    <>
      <main className="flex flex-1 flex-col gap-6 px-5 pt-4 pb-8">
        <Hero
          tone="paused"
          icon={<CircleOffIcon absoluteStrokeWidth />}
          badges={
            <Badge variant="warning">{m.savings_state_unavailable()}</Badge>
          }
          title={m.savings_unavailable_title()}
        >
          {note ? (
            <p className="text-body-lg text-pretty text-muted-foreground">
              {note}
            </p>
          ) : null}
        </Hero>
        <p className="flex items-start gap-3 text-body text-pretty">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground [&_svg]:size-3.5">
            <CheckIcon absoluteStrokeWidth />
          </span>
          {reassurance}
        </p>
      </main>
      <ScreenActions>
        {retry ? (
          <Button className="w-full" disabled={checking} onClick={checkAgain}>
            {m.common_retry()}
          </Button>
        ) : null}
        <Button
          className="w-full"
          variant={retry ? "secondary" : "default"}
          nativeButton={false}
          render={<Link to="/home" />}
        >
          {m.common_back_home()}
        </Button>
      </ScreenActions>
    </>
  );
}

const routeUnavailable = () => (
  <Unavailable retry={false} reassurance={m.savings_still_works()} />
);

const unchecked = (failure: WalletUnavailable) => {
  const notice = unavailableNotice(failure);

  return (
    <Unavailable
      note={notice.message}
      retry={notice.actionable}
      reassurance={m.savings_balance_unchanged()}
    />
  );
};

const activationView = (
  outcome: SavingsActivationOutcome,
  activatedHere: boolean,
  onActivated: () => void,
) =>
  isUnavailable(outcome)
    ? unchecked(outcome)
    : Match.valueTags(outcome, {
        SavingsNotActivated: () =>
          activatedHere ? (
            <Activated />
          ) : (
            <NotActivated action={<Activation onActivated={onActivated} />} />
          ),
        SavingsActivated: () => <Activated />,
        NoWallet: routeUnavailable,
        UnsupportedDevice: routeUnavailable,
      });

const savingsView = (
  { availability, activation }: SavingsRead,
  activatedHere: boolean,
  onActivated: () => void,
) =>
  Match.valueTags(availability, {
    YieldRouteVerified: () =>
      Option.match(activation, {
        onNone: () => <NotActivated action={<ComingSoon />} />,
        onSome: (outcome) =>
          activationView(outcome, activatedHere, onActivated),
      }),
    YieldRouteMismatched: routeUnavailable,
    YieldRouteIncomplete: routeUnavailable,
    YieldRouteDisabled: routeUnavailable,
    YieldRouteUnreachable: () => (
      <Unavailable
        note={m.savings_check_failed()}
        retry
        reassurance={m.savings_balance_unchanged()}
      />
    ),
    ...whenUnavailable(unchecked),
  });

const savingsState = ({ availability, activation }: SavingsRead) =>
  Option.match(activation, {
    onNone: () => availability._tag,
    onSome: (outcome) => outcome._tag,
  });

function SavingsScreen() {
  const read = Route.useLoaderData();
  const [activatedHere, setActivatedHere] = useState(false);

  return (
    <SavingsFrame>
      <div
        data-testid="savings-availability"
        data-state={savingsState(read)}
        className="flex flex-1 flex-col"
      >
        {savingsView(read, activatedHere, () => setActivatedHere(true))}
      </div>
    </SavingsFrame>
  );
}
