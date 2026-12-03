import { useState } from "react";
import {
  ArrowLeftRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  CircleOffIcon,
  CloudOffIcon,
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
import { investingAvailability } from "@/invested/invested.functions";
import { unavailableNotice } from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/invested")({
  ssr: false,
  preload: false,
  pendingMs: 0,
  pendingComponent: InvestedPending,
  loader: () => Effect.runPromise(investingAvailability),
  component: InvestedScreen,
});

function InvestedFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.invested_title()}
        label={m.common_back()}
        icon={<ChevronLeftIcon absoluteStrokeWidth />}
        link={<Link to="/home" />}
      />
      {children}
    </Screen>
  );
}

function InvestedPending() {
  return (
    <InvestedFrame>
      <main
        aria-busy="true"
        aria-label={m.invested_checking()}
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
    </InvestedFrame>
  );
}

type Tone = "growing" | "paused";

function Hero({
  tone,
  icon,
  title,
  children,
}: {
  tone: Tone;
  icon: React.ReactNode;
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

function StillWorks({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-3 text-body text-pretty">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground [&_svg]:size-3.5">
        <CheckIcon absoluteStrokeWidth />
      </span>
      {children}
    </p>
  );
}

function GoHomeButton({ variant }: { variant: "default" | "secondary" }) {
  return (
    <Button
      className="w-full"
      variant={variant}
      nativeButton={false}
      render={<Link to="/home" />}
    >
      {m.common_back_home()}
    </Button>
  );
}

function ComingSoon() {
  return (
    <>
      <main className="flex flex-1 flex-col gap-8 px-5 pt-4 pb-8">
        <Hero
          tone="growing"
          icon={<SproutIcon absoluteStrokeWidth />}
          title={m.invested_intro_title()}
        >
          <p className="text-body-lg text-pretty text-muted-foreground">
            {m.invested_intro_note()}
          </p>
          {networkSetting === "testnet" ? (
            <Badge variant="neutral">{m.invested_test()}</Badge>
          ) : null}
        </Hero>
        <ul className="flex flex-col gap-6">
          <Benefit
            icon={<TrendingUpIcon absoluteStrokeWidth />}
            title={m.invested_earns_title()}
            note={m.invested_earns_note()}
          />
          <Benefit
            icon={<ArrowLeftRightIcon absoluteStrokeWidth />}
            title={m.invested_choose_title()}
            note={m.invested_choose_note()}
          />
          <Benefit
            icon={<FingerprintIcon absoluteStrokeWidth />}
            title={m.invested_approve_title()}
            note={m.invested_approve_note()}
          />
        </ul>
      </main>
      <ScreenActions>
        <p className="w-full rounded-lg bg-muted px-4 py-3 text-center text-label text-pretty">
          {m.invested_coming_soon()}
        </p>
      </ScreenActions>
    </>
  );
}

function Unavailable() {
  return (
    <>
      <main className="flex flex-1 flex-col gap-6 px-5 pt-4 pb-8">
        <Hero
          tone="paused"
          icon={<CircleOffIcon absoluteStrokeWidth />}
          title={m.invested_unavailable_title()}
        />
        <StillWorks>{m.invested_still_works()}</StillWorks>
      </main>
      <ScreenActions>
        <GoHomeButton variant="default" />
      </ScreenActions>
    </>
  );
}

function Unchecked({ note, retry }: { note: string; retry: boolean }) {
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
          icon={<CloudOffIcon absoluteStrokeWidth />}
          title={m.invested_check_failed()}
        >
          <p className="text-body-lg text-pretty text-muted-foreground">
            {note}
          </p>
        </Hero>
        <StillWorks>{m.invested_available_unchanged()}</StillWorks>
      </main>
      <ScreenActions>
        {retry ? (
          <Button className="w-full" disabled={checking} onClick={checkAgain}>
            {m.common_retry()}
          </Button>
        ) : null}
        <GoHomeButton variant={retry ? "secondary" : "default"} />
      </ScreenActions>
    </>
  );
}

const walletUnchecked = (failure: WalletUnavailable) => {
  const notice = unavailableNotice(failure);

  return <Unchecked note={notice.message} retry={notice.actionable} />;
};

const availabilityView = (outcome: YieldAvailability | WalletUnavailable) =>
  Match.valueTags(outcome, {
    YieldRouteVerified: () => <ComingSoon />,
    YieldRouteMismatched: () => <Unavailable />,
    YieldRouteIncomplete: () => <Unavailable />,
    YieldRouteDisabled: () => <Unavailable />,
    YieldRouteUnreachable: () => (
      <Unchecked note={m.invested_check_later()} retry />
    ),
    Offline: walletUnchecked,
    ServerUnreachable: walletUnchecked,
    LedgerUnreachable: walletUnchecked,
    ServiceFailed: walletUnchecked,
    SessionRequired: walletUnchecked,
    RateLimited: walletUnchecked,
    InvalidResponse: walletUnchecked,
  });

function InvestedScreen() {
  const outcome = Route.useLoaderData();

  return (
    <InvestedFrame>
      <div
        data-testid="invested-availability"
        data-state={outcome._tag}
        className="flex flex-1 flex-col"
      >
        {availabilityView(outcome)}
      </div>
    </InvestedFrame>
  );
}
