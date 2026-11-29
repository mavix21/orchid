import { Link, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import type {
  InvalidAddress,
  UnsupportedDevice,
  WalletUnavailable,
} from "@workspace/wallet";
import * as Match from "effect/Match";

import {
  Screen,
  ScreenActions,
  ScreenNote,
  ScreenStatus,
} from "@/components/screen";
import { m } from "@/paraglide/messages";
import { UnavailableNotice, unavailableNotice } from "@/wallet/unavailable";

export function AssistantUnavailable({
  overview,
}: {
  overview: InvalidAddress | UnsupportedDevice | WalletUnavailable;
}) {
  const router = useRouter();

  const notice = Match.value(overview).pipe(
    Match.tag(
      "InvalidAddress",
      () => new UnavailableNotice(m.common_stored_key_invalid(), false),
    ),
    Match.tag(
      "UnsupportedDevice",
      () => new UnavailableNotice(m.device_cannot_read_key(), false),
    ),
    Match.orElse(unavailableNotice),
  );

  return (
    <Screen>
      <ScreenStatus title={m.agent_asset_unavailable()}>
        <ScreenNote>{notice.message}</ScreenNote>
      </ScreenStatus>
      <ScreenActions>
        {notice.actionable ? (
          <Button className="w-full" onClick={() => void router.invalidate()}>
            {m.common_retry()}
          </Button>
        ) : null}
        <Button
          className="w-full"
          variant={notice.actionable ? "secondary" : "default"}
          nativeButton={false}
          render={<Link to="/home" />}
        >
          {m.common_back_home()}
        </Button>
      </ScreenActions>
    </Screen>
  );
}
