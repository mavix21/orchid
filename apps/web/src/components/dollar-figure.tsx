import {
  type Amount,
  baseAsset,
  formatAmount,
  precisionOf,
} from "@workspace/wallet";
import { cn } from "@workspace/ui/lib/utils";

import { moneyDigits } from "@/send/money";

export function DollarFigure({
  dollars,
  className,
  ...props
}: { dollars: Amount } & Omit<React.ComponentProps<"p">, "children">) {
  const { whole, cents } = moneyDigits(dollars);

  return (
    <p
      className={cn("flex items-baseline font-display", className)}
      data-amount={formatAmount(dollars, precisionOf(baseAsset))}
      {...props}
    >
      <span>${whole}</span>
      <span className="text-muted-foreground">.{cents}</span>
    </p>
  );
}
