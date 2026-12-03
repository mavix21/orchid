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
  type WalletUnavailable,
  type YieldAvailability,
  networkSetting,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";

import { Screen, ScreenActions } from "@/components/screen";
import { TopNav } from "@/components/top-nav";
import { savingsAvailability } from "@/savings/savings.functions";
import { unavailableNotice } from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/savings")({
  ssr: false,
  preload: false,
  pendingMs: 0,
  pendingComponent: SavingsPending,
  loader: () => Effect.runPromise(savingsAvailability),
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

function NotActivated() {
  return (
    <>
      <main className="flex flex-1 flex-col gap-8 px-5 pt-4 pb-8">
        <Hero
          tone="growing"
          icon={<SproutIcon absoluteStrokeWidth />}
          badges={
            <>
              <Badge variant="neutral">{m.savings_state_not_activated()}</Badge>
              {networkSetting === "testnet" ? (
                <Badge variant="neutral">{m.savings_test()}</Badge>
              ) : null}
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
      <ScreenActions>
        <p className="w-full rounded-lg bg-muted px-4 py-3 text-center text-label text-pretty">
          {m.savings_coming_soon()}
        </p>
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

const availabilityView = (outcome: YieldAvailability | WalletUnavailable) =>
  Match.valueTags(outcome, {
    YieldRouteVerified: () => <NotActivated />,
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

function SavingsScreen() {
  const outcome = Route.useLoaderData();

  return (
    <SavingsFrame>
      <div
        data-testid="savings-availability"
        data-state={outcome._tag}
        className="flex flex-1 flex-col"
      >
        {availabilityView(outcome)}
      </div>
    </SavingsFrame>
  );
}
