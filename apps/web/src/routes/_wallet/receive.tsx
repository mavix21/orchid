import { XIcon } from "lucide-react";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import * as Match from "effect/Match";

import { OrchidPending } from "@/components/orchid-pending";
import { Screen } from "@/components/screen";
import { LoadFailure } from "@/components/load-failure";
import { TopNav } from "@/components/top-nav";
import { DepositAddress } from "@/receive/deposit-address";
import { type OpeningCopy, OpeningFlow } from "@/wallet/opening-flow";
import { shownOverview } from "@/wallet/shown-overview";
import {
  UnavailableNotice,
  unavailableNotice,
  whenUnavailable,
} from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

const depositCopy = (): OpeningCopy => ({
  preparing: m.deposit_preparing(),
  confirming: m.deposit_preparing(),
  title: m.opening_title(),
  explanation: m.deposit_opening_explanation(),
  action: m.opening_action(),
});

export const Route = createFileRoute("/_wallet/receive")({
  ssr: false,
  pendingMs: 0,
  pendingComponent: () => (
    <ReceiveFrame>
      <OrchidPending title={m.deposit_preparing()} />
    </ReceiveFrame>
  ),
  loader: async ({ context }) =>
    shownOverview(await context.walletClient.overview()),
  component: Receive,
});

function ReceiveFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.deposit_title()}
        label={m.common_close()}
        icon={<XIcon absoluteStrokeWidth />}
        link={<Link to="/home" />}
      />
      {children}
    </Screen>
  );
}

function Receive() {
  const router = useRouter();
  const shown = Route.useLoaderData();

  const opening = (username: string) => (
    <OpeningFlow
      username={username}
      copy={depositCopy()}
      onOpened={() => void router.invalidate()}
    />
  );

  return (
    <ReceiveFrame>
      {Match.valueTags(shown, {
        Holding: ({ profile }) => <DepositAddress address={profile.address} />,
        NeedsReopening: ({ profile }) => opening(profile.username),
        InvalidAddress: () => (
          <LoadFailure
            title={m.deposit_unavailable_title()}
            notice={new UnavailableNotice(m.common_stored_key_invalid(), false)}
          />
        ),
        UnsupportedDevice: () => (
          <LoadFailure
            title={m.deposit_unavailable_title()}
            notice={new UnavailableNotice(m.device_cannot_read_key(), false)}
          />
        ),
        ...whenUnavailable((failure) => (
          <LoadFailure
            title={m.deposit_unavailable_title()}
            notice={unavailableNotice(failure)}
          />
        )),
      })}
    </ReceiveFrame>
  );
}
