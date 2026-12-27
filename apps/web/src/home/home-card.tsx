import { Link } from "@tanstack/react-router";
import { cn } from "@workspace/ui/lib/utils";

import { NewBalanceBadge } from "@/portfolio/new-balance-badge";
import { m } from "@/paraglide/messages";
import { type HomeView, matchesHomeView, portfolioSearch } from "./home-view";

const tabClass =
  "flex flex-1 items-center justify-center rounded-4xl text-label text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:font-semibold aria-[current=page]:text-foreground";

function RestingTab({ view }: { view: HomeView }) {
  return (
    <svg
      viewBox="0 0 360 80"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn(
        "absolute inset-x-0 top-0 h-20 w-full",
        view === "portfolio" && "-scale-x-100",
      )}
    >
      <path
        d="M154 0Q180 0 180 26Q180 52 206 52H328Q360 52 360 80V0Z"
        className="fill-canvas"
      />
      <path
        d="M154 0Q180 0 180 26Q180 52 206 52H328Q360 52 360 80"
        fill="none"
        vectorEffect="non-scaling-stroke"
        className="stroke-border dark:stroke-card"
      />
    </svg>
  );
}

export function HomeCard({
  view,
  children,
}: {
  view: HomeView;
  children: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-4xl border bg-card dark:border-card">
      <RestingTab view={view} />
      <nav aria-label={m.nav_home_views()} className="relative flex h-13">
        <Link
          to="/home"
          activeOptions={matchesHomeView}
          className={tabClass}
          data-testid="wallet-tab"
        >
          {m.nav_wallet()}
        </Link>
        <Link
          to="/home"
          search={portfolioSearch}
          activeOptions={matchesHomeView}
          className={tabClass}
          data-testid="portfolio-tab"
        >
          <span className="relative">
            {m.nav_portfolio()}
            <NewBalanceBadge className="absolute top-1/2 left-full ml-1.5 -translate-y-1/2" />
          </span>
        </Link>
      </nav>
      <div className="relative px-4.5 pt-7 pb-5">{children}</div>
    </section>
  );
}
