import { AssetId } from "@workspace/wallet";
import * as Schema from "effect/Schema";

export const RecipientText = Schema.String.check(Schema.isMaxLength(128));

export const DecimalAmount = Schema.String.check(
  Schema.isPattern(/^[0-9]+(\.[0-9]{1,7})?$/u),
).annotate({ description: "A decimal amount such as 5 or 12.50" });

const AssetParameter = AssetId.annotate({
  description: "The asset id from wallet_overview or choose_asset",
});

export const heldAmountInput = {
  asset: AssetParameter,
  amount: DecimalAmount,
};

export const transferInput = {
  recipient: RecipientText,
  ...heldAmountInput,
};
