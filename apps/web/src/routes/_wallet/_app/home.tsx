import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import {
  type ActivityOutcome,
  Amount,
  type Holding,
  type UnclaimedFunds,
  type WalletUnavailable,
  baseAsset,
} from "@workspace/wallet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import { RecentActivity } from "@/activity/recent-activity";
import { WillowLauncher } from "@/agent/willow-launcher";
import { BalanceHeader } from "@/components/balance-header";
import { HomeSkeleton } from "@/components/home-skeleton";
import { Screen, ScreenNote, ScreenStatus } from "@/components/screen";
import { SavingsEntry } from "@/savings/savings-entry";
import {
  type DeviceHome,
  OpeningFlow,
  readHome,
  useHomeRead,
} from "@/home/home-read";
import { rendersForSession } from "@/wallet/session-render";
import { unavailableNotice, whenUnavailable } from "@/wallet/unavailable";
import { WaitingPayment } from "@/wallet/waiting-payment";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/_app/home")({
  ssr: rendersForSession,
  pendingMs: 0,
  pendingComponent: HomeSkeleton,
  loader: ({ cause }) => readHome(cause === "stay"),
  component: HomeScreen,
});

function HomeScreen() {
  const shown = useHomeRead(Route.id, Route.useLoaderData());

  return Option.match(shown, {
    onNone: () => <HomeSkeleton />,
    onSome: (home) => <HomeView home={home} />,
  });
}

function HomeView({ home }: { home: DeviceHome }) {
  const { overview, arrival, activity } = home;

  return Match.valueTags(overview, {
    Holding: (holding) => (
      <Home holding={holding} arrival={arrival} activity={activity} />
    ),
    NeedsReopening: ({ profile }) => <Reopening username={profile.username} />,
    InvalidAddress: () => <Problem message={m.common_stored_key_invalid()} />,
    UnsupportedDevice: () => <Problem message={m.device_cannot_read_key()} />,
    ...whenUnavailable((failure) => <Unavailable failure={failure} />),
  });
}

function Home({
  holding,
  arrival,
  activity,
}: {
  holding: Holding;
  arrival: Option.Option<UnclaimedFunds>;
  activity: ActivityOutcome;
}) {
  const router = useRouter();

  const dollars =
    holding.balances.find((balance) => balance.asset.id === baseAsset.id)
      ?.amount ?? Amount.make(0n);

  return (
    <Screen>
      <main className="flex flex-1 flex-col gap-10 px-5 pt-2 pb-40 md:pb-24">
        <BalanceHeader username={holding.profile.username} dollars={dollars} />
        {Option.isSome(arrival) ? (
          <WaitingPayment
            key={arrival.value.id}
            payment={arrival.value}
            onReceived={() => router.invalidate()}
          />
        ) : null}
        <SavingsEntry />
        <RecentActivity activity={activity} />
      </main>
      <WillowLauncher holding={holding} />
    </Screen>
  );
}

function Reopening({ username }: { username: string }) {
  const router = useRouter();

  return (
    <Screen>
      <div className="flex flex-1 flex-col pb-30 md:pb-16">
        <OpeningFlow username={username} onOpened={() => router.invalidate()} />
      </div>
    </Screen>
  );
}

function Unavailable({ failure }: { failure: WalletUnavailable }) {
  const { message, actionable } = unavailableNotice(failure);

  return <Problem message={message} actionable={actionable} />;
}

function Problem({
  message,
  actionable = true,
}: {
  message: string;
  actionable?: boolean;
}) {
  const router = useRouter();

  return (
    <Screen>
      <ScreenStatus title={m.common_account_load_failed()}>
        <ScreenNote>{message}</ScreenNote>
        {actionable ? (
          <Button className="mt-4 w-full" onClick={() => router.invalidate()}>
            {m.common_retry()}
          </Button>
        ) : null}
      </ScreenStatus>
    </Screen>
  );
}
