import { Link, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import type { Holding } from "@workspace/wallet";
import * as Match from "effect/Match";

import { ScreenActions, ScreenNote, ScreenStatus } from "@/components/screen";
import {
  UnavailableNotice,
  unavailableNotice,
  whenUnavailable,
} from "@/wallet/unavailable";
import type { ShownOverview } from "@/wallet/session-reads";
import { m } from "@/paraglide/messages";

export type UnavailableOverview = Exclude<typeof ShownOverview.Type, Holding>;

export function SendUnavailable({
  overview,
}: {
  overview: UnavailableOverview;
}) {
  const router = useRouter();

  const notice = Match.valueTags(overview, {
    NeedsReopening: ({ profile }) =>
      new UnavailableNotice(
        m.send_needs_reopening({ username: profile.username }),
        false,
      ),
    InvalidAddress: () =>
      new UnavailableNotice(m.common_stored_key_invalid(), false),
    UnsupportedDevice: () =>
      new UnavailableNotice(m.device_cannot_read_key(), false),
    ...whenUnavailable(unavailableNotice),
  });

  return (
    <>
      <ScreenStatus title={m.send_unavailable_title()}>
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
    </>
  );
}
