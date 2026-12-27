import { ChartPieIcon, ClockIcon, HouseIcon, SettingsIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";

import { matchesHomeView, portfolioSearch } from "@/home/home-view";
import { NewBalanceBadge } from "@/portfolio/new-balance-badge";
import { m } from "@/paraglide/messages";

const itemClass =
  "relative flex h-12 w-16 items-center justify-center rounded-full text-icon-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-accent aria-[current=page]:text-icon-accent [&_svg]:size-6";

export function TabBar() {
  return (
    <nav
      aria-label={m.nav_main()}
      className="fixed bottom-safe left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card p-1 md:hidden dark:border-card"
    >
      <Link
        to="/home"
        activeOptions={matchesHomeView}
        aria-label={m.nav_wallet()}
        className={itemClass}
      >
        <HouseIcon />
      </Link>
      <Link
        to="/home"
        search={portfolioSearch}
        activeOptions={matchesHomeView}
        className={itemClass}
        data-testid="portfolio-bar-item"
      >
        <ChartPieIcon />
        <span className="sr-only">{m.nav_portfolio()}</span>
        <NewBalanceBadge className="absolute top-2 right-3.5 ring-2 ring-card" />
      </Link>
      <Link to="/activity" aria-label={m.nav_activity()} className={itemClass}>
        <ClockIcon />
      </Link>
      <Link
        to="/settings"
        aria-label={m.settings_title()}
        className={itemClass}
      >
        <SettingsIcon />
      </Link>
    </nav>
  );
}
