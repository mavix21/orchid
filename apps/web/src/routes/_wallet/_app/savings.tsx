import { useState } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import type { WalletUnavailable, YieldAvailability } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";

import { Screen } from "@/components/screen";
import { savingsAvailability } from "@/savings/savings.functions";
import { unavailableNotice } from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/_app/savings")({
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
      <main className="flex flex-1 flex-col gap-8 px-5 pt-6 pb-30 md:pt-2 md:pb-16">
        <h1 className="font-display text-h1">{m.savings_title()}</h1>
        {children}
      </main>
    </Screen>
  );
}

function SavingsPending() {
  return (
    <SavingsFrame>
      <Skeleton aria-label={m.savings_checking()} className="h-24 w-full" />
    </SavingsFrame>
  );
}

interface Notice {
  readonly title: string;
  readonly note?: string;
  readonly retry: boolean;
}

const unverified = (): Notice => ({
  title: m.savings_unavailable_title(),
  note: m.savings_unverified(),
  retry: false,
});

const unchecked = (failure: WalletUnavailable): Notice => {
  const notice = unavailableNotice(failure);

  return {
    title: m.savings_check_failed(),
    note: notice.message,
    retry: notice.actionable,
  };
};

const noticeOf = (outcome: YieldAvailability | WalletUnavailable) =>
  Match.valueTags(outcome, {
    YieldRouteVerified: ({ delegationImplementation }): Notice => ({
      title: m.savings_test_vault_title(),
      note:
        delegationImplementation === "unavailable"
          ? m.savings_activation_pending()
          : undefined,
      retry: false,
    }),
    YieldRouteMismatched: unverified,
    YieldRouteIncomplete: unverified,
    YieldRouteDisabled: (): Notice => ({
      title: m.savings_unavailable_title(),
      note: m.savings_closed(),
      retry: false,
    }),
    YieldRouteUnreachable: (): Notice => ({
      title: m.savings_check_failed(),
      note: m.savings_check_later(),
      retry: true,
    }),
    Offline: unchecked,
    ServerUnreachable: unchecked,
    LedgerUnreachable: unchecked,
    ServiceFailed: unchecked,
    SessionRequired: unchecked,
    RateLimited: unchecked,
    InvalidResponse: unchecked,
  });

function SavingsScreen() {
  const router = useRouter();
  const outcome = Route.useLoaderData();
  const [checking, setChecking] = useState(false);
  const notice = noticeOf(outcome);

  const checkAgain = async () => {
    setChecking(true);
    await router.invalidate();
    setChecking(false);
  };

  return (
    <SavingsFrame>
      <section
        role="status"
        data-testid="savings-availability"
        data-state={outcome._tag}
        className="flex flex-col gap-3 rounded-lg bg-muted p-4"
      >
        <h2 className="text-label-lg">{notice.title}</h2>
        {notice.note ? (
          <p className="text-body text-muted-foreground">{notice.note}</p>
        ) : null}
        {notice.retry ? (
          <Button className="w-full" disabled={checking} onClick={checkAgain}>
            {m.common_retry()}
          </Button>
        ) : null}
      </section>
    </SavingsFrame>
  );
}
