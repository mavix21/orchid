import { ItemMedia } from "@workspace/ui/components/item";
import type { Asset } from "@workspace/wallet";

import { TokenIcon } from "@/components/token-icon";

export function TokenMark({
  asset,
  children,
}: {
  asset: Asset;
  children: React.ReactNode;
}) {
  return (
    <ItemMedia className="relative w-fit">
      <TokenIcon asset={asset} size="lg" />
      <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full bg-accent text-icon-accent ring-2 ring-card [&_svg]:size-3">
        {children}
      </span>
    </ItemMedia>
  );
}
