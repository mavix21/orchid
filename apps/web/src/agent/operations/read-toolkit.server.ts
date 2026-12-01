import * as Toolkit from "effect/ai/Toolkit";
import { AssessTransfer, assessTransfer } from "./assess-transfer.server";
import { CheckRecipient, checkRecipient } from "./check-recipient.server";
import { PaymentLinks, paymentLinks } from "./payment-links.server";
import { RecentActivity, recentActivity } from "./recent-activity.server";
import { WalletOverview, walletOverview } from "./wallet-overview.server";

export const readToolNames = [
  WalletOverview.name,
  RecentActivity.name,
  PaymentLinks.name,
  CheckRecipient.name,
  AssessTransfer.name,
];

export const ReadToolkit = Toolkit.make(
  WalletOverview,
  RecentActivity,
  PaymentLinks,
  CheckRecipient,
  AssessTransfer,
);

export const readHandlers = {
  wallet_overview: () => walletOverview(),
  recent_activity: () => recentActivity(),
  payment_links: () => paymentLinks(),
  check_recipient: checkRecipient,
  assess_transfer: assessTransfer,
};

export const readToolkitLayer = ReadToolkit.toLayer(readHandlers);
