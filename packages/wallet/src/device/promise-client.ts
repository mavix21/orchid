import * as Effect from "effect/Effect";
import type { WalletClient, WalletEffects } from "./client-interfaces";

export const walletClientOf = (effects: WalletEffects): WalletClient => {
  return {
    overview: () => Effect.runPromise(effects.overview()),
    adoptOverview: (address, prefetched) =>
      Effect.runPromise(effects.adoptOverview(address, prefetched)),
    saved: () => Effect.runPromise(effects.saved()),
    sessionChallenge: () => Effect.runPromise(effects.sessionChallenge()),
    confirmSession: (challenge) =>
      Effect.runPromise(effects.confirmSession(challenge)),
    reviewOpening: (usernameText) =>
      Effect.runPromise(effects.reviewOpening(usernameText)),
    confirmOpening: (shown) => Effect.runPromise(effects.confirmOpening(shown)),
    restore: () => Effect.runPromise(effects.restore()),
    cancelRestore: () => Effect.runPromise(effects.cancelRestore()),
    review: (intent) => Effect.runPromise(effects.review(intent)),
    confirm: (shown) => Effect.runPromise(effects.confirm(shown)),
    resume: (id) => Effect.runPromise(effects.resume(id)),
    reviewPaymentLink: (intent) =>
      Effect.runPromise(effects.reviewPaymentLink(intent)),
    confirmPaymentLink: (shown) =>
      Effect.runPromise(effects.confirmPaymentLink(shown)),
    paymentLinks: () => Effect.runPromise(effects.paymentLinks()),
    resolvePaymentLink: () => Effect.runPromise(effects.resolvePaymentLink()),
    revealPaymentLink: (target) =>
      Effect.runPromise(effects.revealPaymentLink(target)),
    reviewReclaim: (target) => Effect.runPromise(effects.reviewReclaim(target)),
    confirmReclaim: (shown) => Effect.runPromise(effects.confirmReclaim(shown)),
    paymentLink: (code) => Effect.runPromise(effects.paymentLink(code)),
    reviewLinkReceive: (code) =>
      Effect.runPromise(effects.reviewLinkReceive(code)),
    confirmLinkReceive: (shown, code) =>
      Effect.runPromise(effects.confirmLinkReceive(shown, code)),
    resumeLinkReceive: (shown) =>
      Effect.runPromise(effects.resumeLinkReceive(shown)),
    reviewExternalLinkClaim: (code, intent) =>
      Effect.runPromise(effects.reviewExternalLinkClaim(code, intent)),
    confirmExternalLinkClaim: (shown, code) =>
      Effect.runPromise(effects.confirmExternalLinkClaim(shown, code)),
    resumeExternalLinkClaim: (shown) =>
      Effect.runPromise(effects.resumeExternalLinkClaim(shown)),
    quotePayout: (code, currency) =>
      Effect.runPromise(effects.quotePayout(code, currency)),
    reviewPayout: (code, destination, quoted) =>
      Effect.runPromise(effects.reviewPayout(code, destination, quoted)),
    confirmPayout: (shown, code) =>
      Effect.runPromise(effects.confirmPayout(shown, code)),
    followPayout: (id) => Effect.runPromise(effects.followPayout(id)),
  };
};
