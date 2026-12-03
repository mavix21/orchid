import { ChevronRightIcon, TrendingUpIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Amount } from "@workspace/wallet";

import { DollarFigure } from "@/components/dollar-figure";
import { m } from "@/paraglide/messages";

const nothingInvested = Amount.make(0n);

export function InvestedEntry() {
  return (
    <Link
      to="/invested"
      data-testid="open-invested"
      className="group/entry flex items-center gap-4 rounded-lg border border-border bg-background p-4 outline-none transition duration-150 ease-out hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-99"
    >
      <div className="flex flex-1 flex-col gap-1">
        <p className="text-label text-muted-foreground">{m.invested_title()}</p>
        <DollarFigure dollars={nothingInvested} className="text-h2" />
        <p className="flex items-center gap-1.5 text-label text-accent-foreground">
          <TrendingUpIcon absoluteStrokeWidth className="size-4" />
          {m.invested_entry()}
        </p>
      </div>
      <ChevronRightIcon absoluteStrokeWidth className="text-icon-muted" />
    </Link>
  );
}
