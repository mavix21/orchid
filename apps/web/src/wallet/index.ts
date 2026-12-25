import {
  type WalletEffects,
  loadFromServer,
  walletClientOf,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import { noteLapse } from "./session-lapse";

const loaded = loadFromServer(() => import("./client")).pipe(
  Effect.map((client) => client.walletEffects),
);

const withWallet = <A>(use: (wallet: WalletEffects) => Effect.Effect<A>) =>
  loaded.pipe(
    Effect.flatMap(use),
    Effect.catch((failure) => Effect.succeed(failure)),
    Effect.tap(noteLapse),
  );

export const walletEffects: WalletEffects = {
  overview: () => withWallet((wallet) => wallet.overview()),
  adoptOverview: (address, prefetched) =>
    withWallet((wallet) => wallet.adoptOverview(address, prefetched)),
  saved: () => withWallet((wallet) => wallet.saved()),
  sessionChallenge: () => withWallet((wallet) => wallet.sessionChallenge()),
  confirmSession: (challenge) =>
    withWallet((wallet) => wallet.confirmSession(challenge)),
  reviewOpening: (usernameText) =>
    withWallet((wallet) => wallet.reviewOpening(usernameText)),
  confirmOpening: (shown) =>
    withWallet((wallet) => wallet.confirmOpening(shown)),
  restore: () => withWallet((wallet) => wallet.restore()),
  cancelRestore: () => withWallet((wallet) => wallet.cancelRestore()),
  review: (intent) => withWallet((wallet) => wallet.review(intent)),
  confirm: (shown) => withWallet((wallet) => wallet.confirm(shown)),
  resume: (id) => withWallet((wallet) => wallet.resume(id)),
  reviewPaymentLink: (intent) =>
    withWallet((wallet) => wallet.reviewPaymentLink(intent)),
  confirmPaymentLink: (shown) =>
    withWallet((wallet) => wallet.confirmPaymentLink(shown)),
  paymentLinks: () => withWallet((wallet) => wallet.paymentLinks()),
  resolvePaymentLink: () => withWallet((wallet) => wallet.resolvePaymentLink()),
  revealPaymentLink: (target) =>
    withWallet((wallet) => wallet.revealPaymentLink(target)),
  reviewReclaim: (target) =>
    withWallet((wallet) => wallet.reviewReclaim(target)),
  confirmReclaim: (shown) =>
    withWallet((wallet) => wallet.confirmReclaim(shown)),
  paymentLink: (code) => withWallet((wallet) => wallet.paymentLink(code)),
  reviewLinkReceive: (code) =>
    withWallet((wallet) => wallet.reviewLinkReceive(code)),
  confirmLinkReceive: (shown, code) =>
    withWallet((wallet) => wallet.confirmLinkReceive(shown, code)),
  resumeLinkReceive: (shown) =>
    withWallet((wallet) => wallet.resumeLinkReceive(shown)),
  reviewExternalLinkClaim: (code, intent) =>
    withWallet((wallet) => wallet.reviewExternalLinkClaim(code, intent)),
  confirmExternalLinkClaim: (shown, code) =>
    withWallet((wallet) => wallet.confirmExternalLinkClaim(shown, code)),
  resumeExternalLinkClaim: (shown) =>
    withWallet((wallet) => wallet.resumeExternalLinkClaim(shown)),
  quotePayout: (code, currency) =>
    withWallet((wallet) => wallet.quotePayout(code, currency)),
  reviewPayout: (code, destination, quote) =>
    withWallet((wallet) => wallet.reviewPayout(code, destination, quote)),
  confirmPayout: (shown, code) =>
    withWallet((wallet) => wallet.confirmPayout(shown, code)),
  followPayout: (id) => withWallet((wallet) => wallet.followPayout(id)),
};

export const walletClient = walletClientOf(walletEffects);
