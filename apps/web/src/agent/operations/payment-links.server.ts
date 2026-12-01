import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Tool from "effect/ai/Tool";
import { BoundWallet } from "./bound-wallet.server";
import { Refusal, refused, unavailable } from "./refusal.server";
import { LinksView, linksViewOf } from "./views.server";

export const PaymentLinks = Tool.make("payment_links", {
  description:
    "Read the user's open payment links, the ones nobody has claimed yet.",
  success: LinksView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

export const paymentLinks = Effect.fn("AgentTools.paymentLinks")(function* () {
  const wallet = yield* BoundWallet;
  const step = yield* wallet.paymentLinks.pipe(unavailable);

  return yield* Match.value(step).pipe(
    Match.tag("OpenPaymentLinks", (links) =>
      Effect.succeed(linksViewOf(links)),
    ),
    Match.orElse(() => Effect.fail(refused("wallet_not_ready"))),
  );
});
