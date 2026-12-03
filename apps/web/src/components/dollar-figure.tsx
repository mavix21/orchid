import {
  type Amount,
  baseAsset,
  formatAmount,
  precisionOf,
} from "@workspace/wallet";
import { cn } from "@workspace/ui/lib/utils";

import { formattingLocale } from "@/locale/format";

const centDigits = 2;

export function DollarFigure({
  dollars,
  className,
  ...props
}: { dollars: Amount } & Omit<React.ComponentProps<"p">, "children">) {
  const amount = formatAmount(dollars, precisionOf(baseAsset));
  const [units = "0", fraction = ""] = amount.split(".");

  const whole = BigInt(units).toLocaleString(formattingLocale());
  const cents = fraction.slice(0, centDigits).padEnd(centDigits, "0");

  return (
    <p
      className={cn("flex items-baseline font-display", className)}
      data-amount={amount}
      {...props}
    >
      <span>${whole}</span>
      <span className="text-muted-foreground">.{cents}</span>
    </p>
  );
}
