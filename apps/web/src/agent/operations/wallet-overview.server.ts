import * as Effect from "effect/Effect";
import * as Tool from "effect/ai/Tool";
import { BoundWallet } from "./bound-wallet.server";
import { holding } from "./holding.server";
import { Refusal } from "./refusal.server";
import { WalletView, walletViewOf } from "./views.server";

export const WalletOverview = Tool.make("wallet_overview", {
  description: "Read the user's username and balances.",
  success: WalletView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

export const walletOverview = Effect.fn("AgentTools.walletOverview")(
  function* () {
    return walletViewOf(yield* holding);
  },
);
