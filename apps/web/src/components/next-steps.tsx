import { Link } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import * as Option from "effect/Option";

import { m } from "@/paraglide/messages";
import { useSavedUsername } from "@/wallet/use-saved-username";

export function GoHome({
  variant = "default",
}: {
  variant?: "default" | "secondary";
}) {
  return (
    <Button
      className="w-full"
      variant={variant}
      nativeButton={false}
      render={<Link to="/home" data-testid="go-home" />}
    >
      {m.receive_go_account()}
    </Button>
  );
}

export function ViewActivity({ entry }: { entry?: string }) {
  return (
    <Button
      className="w-full"
      variant="secondary"
      nativeButton={false}
      render={
        <Link to="/activity" search={{ entry }} data-testid="view-activity" />
      }
    >
      {m.common_view_activity()}
    </Button>
  );
}

export function JoinOrchid() {
  return (
    <>
      <p className="text-center text-body text-pretty text-muted-foreground">
        {m.common_join_invitation()}
      </p>
      <Button
        className="w-full"
        nativeButton={false}
        render={<Link to="/create-account" data-testid="join-orchid" />}
      >
        {m.welcome_create_account()}
      </Button>
    </>
  );
}

export function HomeOrJoin() {
  const saved = useSavedUsername();

  if (!saved.read) return null;

  return Option.isSome(saved.username) ? <GoHome /> : <JoinOrchid />;
}
