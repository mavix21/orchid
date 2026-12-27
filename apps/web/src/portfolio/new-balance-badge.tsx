import { cn } from "@workspace/ui/lib/utils";

import { m } from "@/paraglide/messages";
import { useUnviewedBalance } from "./noticed-store";

export function NewBalanceBadge({ className }: { className?: string }) {
  return useUnviewedBalance() ? (
    <span
      data-testid="new-balance-badge"
      className={cn("size-2.5 rounded-full bg-primary", className)}
    >
      <span className="sr-only">{m.nav_new_balance()}</span>
    </span>
  ) : null;
}
