import * as Match from "effect/Match";
import { m } from "@/paraglide/messages";
import {
  type Amount,
  type Asset,
  type RecipientCannotReceive,
  baseAsset,
  formatAmount,
  precisionOf,
} from "@workspace/wallet";

import { formattingLocale } from "@/locale/format";

export const centDigits = 2;

export const moneyDigits = (amount: Amount) => {
  const [units = "0", fraction = ""] = formatAmount(
    amount,
    precisionOf(baseAsset),
  ).split(".");

  return {
    whole: BigInt(units).toLocaleString(formattingLocale()),
    cents: fraction.slice(0, centDigits).padEnd(centDigits, "0"),
  };
};

export const amountLabel = (amount: Amount, asset: Asset) =>
  `${formatAmount(amount, precisionOf(asset))} ${asset.code}`;

export const shortAddress = (address: string) =>
  `${address.slice(0, 4)}…${address.slice(-4)}`;

export const cannotReceive = (
  reason: RecipientCannotReceive["reason"],
  { code }: Asset,
) =>
  Match.value(reason).pipe(
    Match.when("no_account", () => m.common_account_cannot_receive()),
    Match.when("no_trustline", () =>
      m.common_recipient_no_trustline({ asset: code }),
    ),
    Match.when("not_authorized", () =>
      m.common_recipient_not_authorized({ asset: code }),
    ),
    Match.when("no_capacity", () =>
      m.common_recipient_no_capacity({ asset: code }),
    ),
    Match.exhaustive,
  );
