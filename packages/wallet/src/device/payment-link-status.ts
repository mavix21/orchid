import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { WalletPort, WalletUnavailable } from "../contract";
import { type LinkCode, linkAddressOf } from "./link-code";
import { LinkCodeMismatch, type PaymentLinkOutcome } from "./outcomes";

export const paymentLinkStatus = Effect.fn("Device.paymentLink")(function* (
  port: Pick<WalletPort, "paymentLink">,
  code: LinkCode,
): Effect.fn.Return<PaymentLinkOutcome, WalletUnavailable> {
  const address = linkAddressOf(code);

  if (Option.isNone(address)) return new LinkCodeMismatch();

  return yield* port.paymentLink(address.value);
});
