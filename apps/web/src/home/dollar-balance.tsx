import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  LinkIcon,
  ListIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { Amount, DollarPrices } from "@workspace/wallet";

import { ActionTile } from "@/components/action-tile";
import { DollarFigure } from "@/components/dollar-figure";
import { HomeCard } from "@/home/home-card";
import { SolesEstimate } from "@/portfolio/soles-estimate";
import { m } from "@/paraglide/messages";

export function DollarBalance({
  dollars,
  prices,
}: {
  dollars: Amount;
  prices: DollarPrices;
}) {
  return (
    <HomeCard view="wallet">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <DollarFigure
            dollars={dollars}
            className="text-display"
            data-testid="home-balance"
          />
          <SolesEstimate dollars={dollars} prices={prices} />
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
            label={m.exchange_action()}
            icon={<ArrowLeftRightIcon />}
            render={<Link to="/exchange" data-testid="open-exchange" />}
          />
          <ActionTile
            label={m.links_title()}
            icon={<ListIcon />}
            render={<Link to="/links" data-testid="open-links" />}
          />
        </div>
      </div>
    </HomeCard>
  );
}
