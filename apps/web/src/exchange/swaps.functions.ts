import { createServerFn } from "@tanstack/react-start";
import {
  AccountAddress,
  Approval,
  DraftSwapStep,
  SwapFundsStep,
  SwapOrder,
  type SwapPort,
  SwapReceiptStep,
  SwapStep,
  SwapTerms,
} from "@workspace/wallet";
import { Wallet } from "@workspace/wallet/server";
import * as Schema from "effect/Schema";

import { answerWallet, speakingFor } from "../server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

const FundsCall = Schema.Struct({ wallet: AccountAddress });

const SwapCall = Schema.Struct({
  terms: SwapTerms,
  approval: Schema.OptionFromNullOr(Approval),
});

const ReceiptCall = Schema.Struct({
  wallet: AccountAddress,
  route: SwapTerms.fields.route,
});

const swapFundsFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof FundsCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(FundsCall, data, SwapFundsStep, (decoded) =>
      speakingFor(
        decoded.wallet,
        Wallet.use((wallet) => wallet.swapFunds(decoded.wallet)),
      ),
    ),
  );

const draftSwapFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof SwapOrder.Encoded>())
  .handler(({ data }) =>
    answerWallet(SwapOrder, data, DraftSwapStep, (order) =>
      speakingFor(
        order.wallet,
        Wallet.use((wallet) => wallet.draftSwap(order)),
      ),
    ),
  );

const swapFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof SwapCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(SwapCall, data, SwapStep, (decoded) =>
      speakingFor(
        decoded.terms.wallet,
        Wallet.use((wallet) => wallet.swap(decoded.terms, decoded.approval)),
      ),
    ),
  );

const swapReceiptFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ReceiptCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ReceiptCall, data, SwapReceiptStep, (decoded) =>
      speakingFor(
        decoded.wallet,
        Wallet.use((wallet) =>
          wallet.swapReceipt(decoded.wallet, decoded.route),
        ),
      ),
    ),
  );

export const swapPort: SwapPort = {
  swapFunds: (wallet) =>
    reach(SwapFundsStep, FundsCall, { wallet }, swapFundsFn),
  draftSwap: (order) => reach(DraftSwapStep, SwapOrder, order, draftSwapFn),
  swap: (terms, approval) =>
    reach(SwapStep, SwapCall, { terms, approval }, swapFn),
  swapReceipt: (wallet, route) =>
    reach(SwapReceiptStep, ReceiptCall, { wallet, route }, swapReceiptFn),
};
