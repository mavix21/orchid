import { ChevronDownIcon } from "lucide-react";
import type { Asset, SwapBalance } from "@workspace/wallet";

import {
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
  ModalTitle,
} from "@/components/modal";
import { OptionRow } from "@/components/option-row";
import { TokenIcon } from "@/components/token-icon";
import { m } from "@/paraglide/messages";

import { currencyName, moneyLabel } from "./exchange-money";

export function CurrencyButton({
  asset,
  label,
  disabled,
  onClick,
  ...props
}: {
  asset: Asset;
  label: string;
  disabled: boolean;
  onClick: () => void;
  "data-testid": string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      data-asset={asset.id}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-secondary pr-3 pl-2.5 text-label-lg transition duration-150 ease-out outline-none hover:bg-pressed focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-97 active:bg-pressed"
      {...props}
    >
      <TokenIcon asset={asset} />
      {currencyName(asset)}
      <ChevronDownIcon
        aria-hidden="true"
        className="size-4 text-icon-muted"
        absoluteStrokeWidth
      />
    </button>
  );
}

export function CurrencyPicker({
  open,
  title,
  balances,
  onChoose,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  balances: ReadonlyArray<SwapBalance>;
  onChoose: (asset: Asset) => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent testId="currency-picker">
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          {balances.map(({ asset, spendable }) => (
            <OptionRow
              key={asset.id}
              title={currencyName(asset)}
              description={m.send_amount_available({
                amount: moneyLabel(spendable, asset),
              })}
              media={<TokenIcon asset={asset} size="lg" />}
              mediaVariant="default"
              render={
                <button
                  type="button"
                  data-testid="currency-option"
                  data-asset={asset.id}
                  onClick={() => onChoose(asset)}
                />
              }
            />
          ))}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
