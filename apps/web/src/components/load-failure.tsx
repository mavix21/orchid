import { useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";

import { ScreenActions, ScreenNote, ScreenStatus } from "@/components/screen";
import { m } from "@/paraglide/messages";
import type { UnavailableNotice } from "@/wallet/unavailable";

export function LoadFailure({
  title,
  notice,
}: {
  title: string;
  notice: UnavailableNotice;
}) {
  const router = useRouter();

  return (
    <>
      <ScreenStatus title={title}>
        <ScreenNote>{notice.message}</ScreenNote>
      </ScreenStatus>
      {notice.actionable ? (
        <ScreenActions>
          <Button className="w-full" onClick={() => void router.invalidate()}>
            {m.common_retry()}
          </Button>
        </ScreenActions>
      ) : null}
    </>
  );
}
