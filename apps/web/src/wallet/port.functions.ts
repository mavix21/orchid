import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import {
  AccountAddress,
  AssetOrder,
  AssetOrderId,
  AssetStep,
  Approval,
  BackupEnrollment,
  EnrollStep,
  EnrollmentChallengeStep,
  ExternalLinkOrder,
  ExternalLinkStep,
  HumanCheckToken,
  LocalCurrency,
  PasskeyAssertion,
  PasskeyChallenge,
  RestoreStep,
  SessionStep,
  OpenStep,
  Overview,
  PaymentLinkReceipt,
  PaymentLinkStep,
  PaymentLinksStep,
  PayoutClaimStep,
  PayoutOrder,
  PayoutQuoteStep,
  PayoutStep,
  ResolveReceiptStep,
  TransferOrder,
  TransferStep,
  WalletClaim,
  type WalletPort,
} from "@workspace/wallet";
import { Principal, Wallet } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  answerSession,
  answerWallet,
  publicly,
  speakingFor,
} from "../server/wallet.server";
import { accepted, reach } from "./reach";
import { takeHumanCheck } from "./human-check";
import { walletHintCookie } from "./wallet-cookie";

const AddressCall = Schema.Struct({ address: AccountAddress });

const OpenCall = Schema.Struct({
  claim: WalletClaim,
  approval: Schema.OptionFromNullOr(Approval),
});

const TransferCall = Schema.Struct({
  order: TransferOrder,
  approval: Schema.OptionFromNullOr(Approval),
});

const ManageCall = Schema.Struct({
  order: AssetOrder,
  approval: Schema.OptionFromNullOr(Approval),
});

const PaymentLinkCall = Schema.Struct({ link: AccountAddress });

const ClaimPaymentLinkCall = Schema.Struct({
  order: ExternalLinkOrder,
  approval: Schema.OptionFromNullOr(Approval),
});

const ResolvePaymentLinkCall = Schema.Struct({
  sender: AccountAddress,
  receipt: PaymentLinkReceipt,
});

const QuotePayoutCall = Schema.Struct({
  link: AccountAddress,
  currency: LocalCurrency,
});

const RequestPayoutCall = Schema.Struct({
  order: PayoutOrder,
  approval: Schema.OptionFromNullOr(Approval),
});

const PayoutCall = Schema.Struct({ id: AssetOrderId });

const EmptyCall = Schema.Struct({});

const EnrollmentChallengeCall = Schema.Struct({
  claim: WalletClaim,
  humanCheck: Schema.OptionFromNullOr(HumanCheckToken),
});

const EnrollCall = Schema.Struct({
  enrollment: BackupEnrollment,
  approval: Approval,
});

const AssertionCall = Schema.Struct({ assertion: PasskeyAssertion });

const RenderedWallet = Schema.Struct({ address: AccountAddress });

const RenderedWalletAnswer = Schema.OptionFromNullOr(RenderedWallet);

const decodeHint = Schema.decodeUnknownOption(RenderedWallet);

const deviceHint = () =>
  Option.flatMap(Option.fromNullishOr(getCookie(walletHintCookie)), (address) =>
    decodeHint({ address }),
  );

const renderedWalletFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof EmptyCall.Encoded>())
  .handler(({ data }) =>
    answerSession(EmptyCall, data, RenderedWalletAnswer, () =>
      Principal.use((principal) => principal.sessionAddress).pipe(
        Effect.map((session) =>
          Option.filter(deviceHint(), ({ address }) =>
            Option.contains(session, address),
          ),
        ),
      ),
    ),
  );

export const renderedWallet = reach(
  RenderedWalletAnswer,
  EmptyCall,
  {},
  renderedWalletFn,
);

const overviewFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AddressCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AddressCall, data, Overview, (decoded) =>
      speakingFor(
        decoded.address,
        Wallet.use((wallet) => wallet.overview(decoded.address)),
      ),
    ),
  );

const openFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof OpenCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(OpenCall, data, OpenStep, (decoded) =>
      publicly(
        Wallet.use((wallet) => wallet.open(decoded.claim, decoded.approval)),
      ),
    ),
  );

const transferFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof TransferCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(TransferCall, data, TransferStep, (decoded) =>
      speakingFor(
        decoded.order.from,
        Wallet.use((wallet) =>
          wallet.transfer(decoded.order, decoded.approval),
        ),
      ),
    ),
  );

const manageFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ManageCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ManageCall, data, AssetStep, (decoded) =>
      Principal.use((principal) =>
        principal.admitsDrafting(decoded.order, decoded.approval),
      ).pipe(
        Effect.andThen(
          Wallet.use((wallet) =>
            wallet.manage(decoded.order, decoded.approval),
          ),
        ),
      ),
    ),
  );

const paymentLinksFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AddressCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AddressCall, data, PaymentLinksStep, (decoded) =>
      speakingFor(
        decoded.address,
        Wallet.use((wallet) => wallet.paymentLinks(decoded.address)),
      ),
    ),
  );

const paymentLinkFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof PaymentLinkCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(PaymentLinkCall, data, PaymentLinkStep, (decoded) =>
      publicly(Wallet.use((wallet) => wallet.paymentLink(decoded.link))),
    ),
  );

const claimPaymentLinkFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ClaimPaymentLinkCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ClaimPaymentLinkCall, data, ExternalLinkStep, (decoded) =>
      publicly(
        Wallet.use((wallet) =>
          wallet.claimPaymentLink(decoded.order, decoded.approval),
        ),
      ),
    ),
  );

const quotePayoutFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof QuotePayoutCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(QuotePayoutCall, data, PayoutQuoteStep, (decoded) =>
      publicly(
        Wallet.use((wallet) =>
          wallet.quotePayout(decoded.link, decoded.currency),
        ),
      ),
    ),
  );

const requestPayoutFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof RequestPayoutCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(RequestPayoutCall, data, PayoutClaimStep, (decoded) =>
      publicly(
        Wallet.use((wallet) =>
          wallet.requestPayout(decoded.order, decoded.approval),
        ),
      ),
    ),
  );

const payoutFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof PayoutCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(PayoutCall, data, PayoutStep, (decoded) =>
      publicly(Wallet.use((wallet) => wallet.payout(decoded.id))),
    ),
  );

const resolvePaymentLinkFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ResolvePaymentLinkCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ResolvePaymentLinkCall, data, ResolveReceiptStep, (decoded) =>
      speakingFor(
        decoded.sender,
        Wallet.use((wallet) =>
          wallet.resolvePaymentLink(decoded.sender, decoded.receipt),
        ),
      ),
    ),
  );

const restoreChallengeFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof EmptyCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(EmptyCall, data, PasskeyChallenge, () =>
      publicly(Wallet.use((wallet) => wallet.restoreChallenge())),
    ),
  );

const enrollmentChallengeFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof EnrollmentChallengeCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(
      EnrollmentChallengeCall,
      data,
      EnrollmentChallengeStep,
      (decoded) =>
        publicly(
          Wallet.use((wallet) =>
            wallet.enrollmentChallenge(decoded.claim, decoded.humanCheck),
          ),
        ),
    ),
  );

const enrollFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof EnrollCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(EnrollCall, data, EnrollStep, (decoded) =>
      publicly(
        Wallet.use((wallet) =>
          wallet.enroll(decoded.enrollment, decoded.approval),
        ),
      ),
    ),
  );

const restoreFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AssertionCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AssertionCall, data, RestoreStep, (decoded) =>
      publicly(Wallet.use((wallet) => wallet.restore(decoded.assertion))),
    ),
  );

const sessionChallengeFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof EmptyCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(EmptyCall, data, PasskeyChallenge, () =>
      publicly(Wallet.use((wallet) => wallet.sessionChallenge())),
    ),
  );

const beginSessionFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AssertionCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AssertionCall, data, SessionStep, (decoded) =>
      publicly(Wallet.use((wallet) => wallet.beginSession(decoded.assertion))),
    ),
  );

export const port: WalletPort = {
  restoreChallenge: () =>
    reach(PasskeyChallenge, EmptyCall, {}, restoreChallengeFn),
  enrollmentChallenge: (claim) =>
    Effect.promise(takeHumanCheck).pipe(
      Effect.flatMap((humanCheck) =>
        reach(
          EnrollmentChallengeStep,
          EnrollmentChallengeCall,
          { claim, humanCheck },
          enrollmentChallengeFn,
        ),
      ),
    ),
  enroll: (enrollment, approval) =>
    reach(EnrollStep, EnrollCall, { enrollment, approval }, enrollFn),
  restore: (assertion) =>
    reach(RestoreStep, AssertionCall, { assertion }, restoreFn),
  sessionChallenge: () =>
    reach(PasskeyChallenge, EmptyCall, {}, sessionChallengeFn),
  beginSession: (assertion) =>
    reach(SessionStep, AssertionCall, { assertion }, beginSessionFn),
  manage: (order, approval) =>
    reach(AssetStep, ManageCall, { order, approval }, manageFn),
  paymentLinks: (address) =>
    reach(PaymentLinksStep, AddressCall, { address }, paymentLinksFn),
  paymentLink: (link) =>
    reach(PaymentLinkStep, PaymentLinkCall, { link }, paymentLinkFn),
  claimPaymentLink: (order, approval) =>
    reach(
      ExternalLinkStep,
      ClaimPaymentLinkCall,
      { order, approval },
      claimPaymentLinkFn,
    ),
  quotePayout: (link, currency) =>
    reach(PayoutQuoteStep, QuotePayoutCall, { link, currency }, quotePayoutFn),
  requestPayout: (order, approval) =>
    reach(
      PayoutClaimStep,
      RequestPayoutCall,
      { order, approval },
      requestPayoutFn,
    ),
  payout: (id) => reach(PayoutStep, PayoutCall, { id }, payoutFn),
  resolvePaymentLink: (sender, receipt) =>
    reach(
      ResolveReceiptStep,
      ResolvePaymentLinkCall,
      { sender, receipt },
      resolvePaymentLinkFn,
    ),
  overview: (address) => reach(Overview, AddressCall, { address }, overviewFn),
  open: (claim, approval) =>
    reach(OpenStep, OpenCall, { claim, approval }, openFn),
  transfer: (order, approval) =>
    reach(TransferStep, TransferCall, { order, approval }, transferFn),
};
