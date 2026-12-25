import { Link } from "@tanstack/react-router";
import * as Match from "effect/Match";

import { HomeOrJoin } from "@/components/next-steps";
import { m } from "@/paraglide/messages";

import { LinkResultScreen, ResultButton, ResultLink } from "./link-result";
import type { LinkScreen } from "./outcomes";
import type { ReceiveAction } from "./receive-outcomes";

export function ClaimResult({
  outcome,
  screen,
  onRecheck,
}: {
  outcome: string;
  screen: LinkScreen<ReceiveAction>;
  onRecheck: () => void;
}) {
  return (
    <LinkResultScreen outcome={outcome} screen={screen}>
      {Match.value(screen.action).pipe(
        Match.when("again", () => (
          <ResultButton onClick={onRecheck}>{m.common_retry()}</ResultButton>
        )),
        Match.when("check", () => (
          <ResultButton onClick={onRecheck}>
            {m.receive_check_again()}
          </ResultButton>
        )),
        Match.when("done", () => (
          <ResultLink link={<Link to="/" />}>{m.receive_go_start()}</ResultLink>
        )),
        Match.when("used", () => <HomeOrJoin />),
        Match.exhaustive,
      )}
    </LinkResultScreen>
  );
}
