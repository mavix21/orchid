import { ChevronRightIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Amount } from "@workspace/wallet";

import { DollarFigure } from "@/components/dollar-figure";
import { PiggyBank } from "@/savings/piggy-bank";
import { m } from "@/paraglide/messages";

const nothingSaved = Amount.make(0n);

export function SavingsEntry() {
  return (
    <Link
      to="/savings"
      data-testid="open-savings"
      className="group/entry flex min-h-32 items-center overflow-hidden rounded-lg border bg-card py-4 pr-2 pl-4.5 dark:border-card outline-none transition duration-150 ease-out hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-99"
    >
      <div className="flex flex-1 flex-col gap-1">
        <p className="text-label text-muted-foreground">{m.savings_title()}</p>
        <DollarFigure dollars={nothingSaved} className="text-h2" />
        <p className="flex items-center gap-0.5 text-label-lg text-accent-foreground">
          {m.savings_entry()}
          <ChevronRightIcon
            absoluteStrokeWidth
            className="size-4 shrink-0 transition-transform duration-150 ease-out group-hover/entry:translate-x-0.5"
          />
        </p>
      </div>
      <PiggyBank className="-my-2 size-28 shrink-0 transition-transform duration-200 ease-out group-hover/entry:-rotate-4 motion-reduce:transition-none" />
    </Link>
  );
}
