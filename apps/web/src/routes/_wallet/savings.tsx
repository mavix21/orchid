import { useState } from "react";
import {
  ArrowLeftRightIcon,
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
import * as Schema from "effect/Schema";

import { Screen, ScreenActions } from "@/components/screen";
import { TopNav } from "@/components/top-nav";
import {
  type SavingsRead,
  activateSavings,
  savingsRead,
} from "@/savings/savings-read";
import { DeviceFailure, useWalletTask } from "@/send/use-wallet-task";
import { unavailableMessage, unavailableNotice } from "@/wallet/unavailable";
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
        className="flex flex-1 flex-col gap-8 px-5 pt-4 pb-8"
      >
        <div className="flex flex-col gap-4">
          <Skeleton variant="avatar" className="size-16" />
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-11 w-full" />
        </div>
        <div className="flex flex-col gap-6">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </main>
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

function Benefit({
  icon,
  title,
  note,
}: {
  icon: React.ReactNode;
  title: string;
  note: string;
}) {
  return (
    <li className="flex items-start gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-accent text-icon-accent [&_svg]:size-5">
        {icon}
      </span>
      <div className="flex flex-col gap-0.5">
        <p className="text-label-lg">{title}</p>
        <p className="text-body text-pretty text-muted-foreground">{note}</p>
      </div>
    </li>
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
      <main className="flex flex-1 flex-col gap-8 px-5 pt-4 pb-8">
        <Hero
          tone="growing"
          icon={<SproutIcon absoluteStrokeWidth />}
          badges={
            <>
              <Badge variant="neutral">{m.savings_state_not_activated()}</Badge>
              <TestBadge />
            </>
          }
          title={m.savings_intro_title()}
        >
          <p className="text-body-lg text-pretty text-muted-foreground">
            {m.savings_intro_note()}
          </p>
        </Hero>
        <ul className="flex flex-col gap-6">
          <Benefit
            icon={<TrendingUpIcon absoluteStrokeWidth />}
            title={m.savings_earns_title()}
            note={m.savings_earns_note()}
          />
          <Benefit
            icon={<ArrowLeftRightIcon absoluteStrokeWidth />}
            title={m.savings_choose_title()}
            note={m.savings_choose_note()}
          />
          <Benefit
            icon={<FingerprintIcon absoluteStrokeWidth />}
            title={m.savings_approve_title()}
            note={m.savings_approve_note()}
          />
        </ul>
      </main>
      <ScreenActions>{action}</ScreenActions>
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
}>;

const ActivationStep = Data.taggedEnum<ActivationStep>();

const isUnavailable = Schema.is(WalletUnavailable);

const activationProblem = (
  answer: ActivateSavingsOutcome | SavingsActivationOutcome | DeviceFailure,
): Option.Option<string> => {
  if (isUnavailable(answer)) return Option.some(unavailableMessage(answer));

  return Match.value(answer).pipe(
    Match.tag("PasskeyCancelled", () => Option.none()),
    Match.tag("SavingsNotActivated", () =>
      Option.some(m.savings_activation_waiting()),
    ),
    Match.orElse(() => Option.some(m.savings_activation_failed())),
  );
};

function Activation() {
  const router = useRouter();
  const task = useWalletTask();

  const [step, setStep] = useState<ActivationStep>(
    ActivationStep.Ready({ problem: Option.none() }),
  );

  const showActivated = async () => {
    await router.invalidate();
    setStep(ActivationStep.Ready({ problem: Option.none() }));
  };

  const activate = () => {
    setStep(ActivationStep.Activating());
    task.run(activateSavings, (answer) => {
      if (
        answer instanceof DeviceFailure ||
        !(answer instanceof SavingsActivated)
      )
        return setStep(
          ActivationStep.Ready({ problem: activationProblem(answer) }),
        );

      void showActivated();
    });
  };

  const activating = ActivationStep.$is("Activating")(step);

  return (
    <>
      {ActivationStep.$is("Ready")(step) && Option.isSome(step.problem) ? (
        <p role="alert" className="text-body text-pretty text-destructive">
          {step.problem.value}
        </p>
      ) : null}
      <Button
        className="w-full"
        data-testid="activate-savings"
        disabled={activating}
        onClick={activate}
      >
        {activating ? m.savings_activating() : m.savings_activate()}
      </Button>
    </>
  );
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

const activationView = (outcome: SavingsActivationOutcome) =>
  isUnavailable(outcome)
    ? unchecked(outcome)
    : Match.valueTags(outcome, {
        SavingsNotActivated: () => <NotActivated action={<Activation />} />,
        SavingsActivated: () => <Activated />,
        NoWallet: routeUnavailable,
        UnsupportedDevice: routeUnavailable,
      });

const savingsView = ({ availability, activation }: SavingsRead) =>
  Match.valueTags(availability, {
    YieldRouteVerified: () =>
      Option.match(activation, {
        onNone: () => <NotActivated action={<ComingSoon />} />,
        onSome: activationView,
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
    Offline: unchecked,
    ServerUnreachable: unchecked,
    LedgerUnreachable: unchecked,
    ServiceFailed: unchecked,
    SessionRequired: unchecked,
    RateLimited: unchecked,
    InvalidResponse: unchecked,
  });

const savingsState = ({ availability, activation }: SavingsRead) =>
  Option.match(activation, {
    onNone: () => availability._tag,
    onSome: (outcome) => outcome._tag,
  });

function SavingsScreen() {
  const read = Route.useLoaderData();

  return (
    <SavingsFrame>
      <div
        data-testid="savings-availability"
        data-state={savingsState(read)}
        className="flex flex-1 flex-col"
      >
        {savingsView(read)}
      </div>
    </SavingsFrame>
  );
}
