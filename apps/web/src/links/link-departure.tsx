import { useEffect, useEffectEvent, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import { Button } from "@workspace/ui/components/button";

import { m } from "@/paraglide/messages";

import type { LinkAtRisk } from "./link-flow-state";

export function useLinkDeparture(atRisk: LinkAtRisk, onLeave: () => void) {
  const held = atRisk !== "none";
  const [asked, setAsked] = useState(false);

  const blocker = useBlocker({
    shouldBlockFn: () => held,
    enableBeforeUnload: held,
    withResolver: true,
  });

  const stay = () => {
    setAsked(false);
    blocker.reset?.();
  };

  const stayWhenRiskChanges = useEffectEvent(stay);

  useEffect(() => stayWhenRiskChanges(), [atRisk]);

  return {
    atRisk,
    open: held && (asked || blocker.status === "blocked"),
    ask: () => setAsked(true),
    stay,
    leave: () => {
      setAsked(false);

      if (blocker.status === "blocked") blocker.proceed();
      else onLeave();
    },
  };
}

export function LinkDepartureAlert({
  departure,
}: {
  departure: ReturnType<typeof useLinkDeparture>;
}) {
  const { atRisk, open, stay, leave } = departure;
  const creating = atRisk === "creating";

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) stay();
      }}
    >
      <AlertDialogContent data-testid="link-departure">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {creating ? m.link_leave_creating_title() : m.link_leave_title()}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {creating ? m.link_leave_creating_note() : m.link_leave_note()}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button
            className="w-full"
            onClick={stay}
            data-testid="stay-with-link"
          >
            {creating ? m.link_leave_creating_stay() : m.link_leave_stay()}
          </Button>
          {creating ? null : (
            <Button
              className="w-full"
              variant="destructive"
              onClick={leave}
              data-testid="confirm-leave-link"
            >
              {m.link_leave_unshared()}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
