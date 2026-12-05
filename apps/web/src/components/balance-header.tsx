import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  LinkIcon,
  ListIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { Amount } from "@workspace/wallet";

import { ActionTile } from "@/components/action-tile";
import { DollarFigure } from "@/components/dollar-figure";
import { FlowerAvatar } from "@/components/flower-avatar";
import { m } from "@/paraglide/messages";

export function BalanceHeader({
  username,
  dollars,
}: {
  username: string;
  dollars: Amount;
}) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <FlowerAvatar username={username} />
        <p
          className="flex-1 truncate text-label-lg"
          data-testid="home-username"
          data-username={username}
        >
          @{username}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <DollarFigure
          dollars={dollars}
          className="text-display"
          data-testid="home-balance"
        />
      </div>
      <div className="flex gap-2">
        <ActionTile
          label={m.common_send()}
          icon={<ArrowUpRightIcon />}
          render={<Link to="/send" data-testid="open-send" />}
        />
        <ActionTile
          label={m.home_action_request()}
          icon={<LinkIcon />}
          render={<Link to="/request" data-testid="open-request" />}
        />
        <ActionTile
          label={m.nav_receive()}
          icon={<ArrowDownLeftIcon />}
          render={<Link to="/receive" data-testid="open-receive" />}
        />
        <ActionTile
          label={m.links_title()}
          icon={<ListIcon />}
          render={<Link to="/links" data-testid="open-links" />}
        />
      </div>
    </section>
  );
}
