import type {
  Asset,
  ReviewExternalLinkOutcome,
  DestinationAddress,
  ExternalLinkReview,
  WalletUnavailable,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Match from "effect/Match";

import {
  LinkScreen,
  deviceFailed,
  interruptedBy,
  stillUnknown,
  thenStillInLink,
} from "@/links/outcomes";
import { cannotReceive, shortAddress } from "@/send/money";
import type { DeviceFailure } from "@/send/use-wallet-task";
import { whenUnavailable } from "@/wallet/unavailable";

import {
  checking,
  codeMismatch,
  notFound,
  unrecognized,
  unresolved,
  used,
} from "./receive-outcomes";
import { ExternalClaimFieldProblem } from "./external-claim-intent";

import { m } from "@/paraglide/messages";

export type ExternalClaimAction = "check" | "done" | "used";

type ExternalClaimConclusion =
  | Exclude<ReviewExternalLinkOutcome, ExternalLinkReview>
  | DeviceFailure;

export type ExternalClaimResult = Data.TaggedEnum<{
  Field: { readonly problem: ExternalClaimFieldProblem };
  RetryLookup: { readonly message: string };
  Concluded: {
    readonly outcome: string;
    readonly screen: LinkScreen<ExternalClaimAction>;
  };
}>;

export const ExternalClaimResult = Data.taggedEnum<ExternalClaimResult>();

const lookupFailedMessage = () => thenStillInLink(m.external_lookup_failed());

const notSent = (message: string) =>
  new LinkScreen<ExternalClaimAction>(
    m.external_not_sent_title(),
    message,
    "check",
  );

const concluded = (
  outcome: ExternalClaimConclusion,
  screen: LinkScreen<ExternalClaimAction>,
) => ExternalClaimResult.Concluded({ outcome: outcome._tag, screen });

const fieldProblem = (field: "destination" | "memo", message: string) =>
  ExternalClaimResult.Field({
    problem: new ExternalClaimFieldProblem(field, message),
  });

const mapResult = (
  outcome: ExternalClaimConclusion,
  asset: Asset,
  mode:
    | { readonly kind: "review" }
    | {
        readonly kind: "confirm";
        readonly sent: string;
        readonly destination: DestinationAddress;
      },
): ExternalClaimResult => {
  const code = asset.code;

  const onUnavailable = (failure: WalletUnavailable) =>
    mode.kind === "review"
      ? ExternalClaimResult.RetryLookup({ message: lookupFailedMessage() })
      : concluded(outcome, interruptedBy(failure, m.external_recheck()));

  return Match.valueTags(outcome, {
    ExternalLinkSettled: () =>
      concluded(
        outcome,
        new LinkScreen<ExternalClaimAction>(
          m.send_sent(),
          mode.kind === "confirm"
            ? m.external_sent({
                amount: mode.sent,
                address: shortAddress(mode.destination),
              })
            : m.external_sent_unknown(),
          "done",
        ),
      ),
    ExternalLinkPending: () => concluded(outcome, checking()),
    PaymentLinkChecking: () => concluded(outcome, checking()),
    ExternalLinkFailed: () =>
      concluded(outcome, notSent(m.claim_incomplete_operation())),
    UnclaimedFundsGone: ({ status }) =>
      concluded(outcome, status === "unresolved" ? unresolved() : used()),
    PaymentLinkUsed: () => concluded(outcome, used()),
    PaymentLinkUnresolved: () => concluded(outcome, unresolved()),
    PaymentLinkUnrecognized: () => concluded(outcome, unrecognized()),
    PaymentLinkNotFound: () => concluded(outcome, notFound()),
    LinkCodeMismatch: () => concluded(outcome, codeMismatch()),
    InvalidAddress: () =>
      fieldProblem("destination", m.common_address_invalid()),
    ExternalMemoRequired: () =>
      fieldProblem("memo", m.external_deposit_needs_memo()),
    MemoNotAllowed: () => fieldProblem("memo", m.external_muxed_note()),
    RecipientCannotReceive: ({ reason }) =>
      fieldProblem("destination", cannotReceive(reason, asset)),
    LinkUnclaimable: ({ reason }) =>
      Match.value(reason).pipe(
        Match.when("destination_is_link", () =>
          fieldProblem("destination", m.external_destination_is_link()),
        ),
        Match.when("destination_is_issuer", () =>
          fieldProblem(
            "destination",
            m.external_destination_is_issuer({ asset: code }),
          ),
        ),
        Match.when("link_account_unexpected", () =>
          concluded(
            outcome,
            new LinkScreen<ExternalClaimAction>(
              m.claim_failed_title(),
              m.claim_still_available(),
              "done",
            ),
          ),
        ),
        Match.exhaustive,
      ),
    NotClaimable: () =>
      concluded(outcome, notSent(thenStillInLink(m.link_try_again()))),
    SponsorshipUnavailable: () =>
      concluded(outcome, notSent(thenStillInLink(m.common_unavailable_now()))),
    DraftRejected: () =>
      concluded(
        outcome,
        mode.kind === "review"
          ? notSent(thenStillInLink(m.claim_request_changed()))
          : stillUnknown(m.claim_request_changed(), m.external_recheck()),
      ),
    DeviceFailure: () =>
      mode.kind === "review"
        ? ExternalClaimResult.RetryLookup({ message: lookupFailedMessage() })
        : concluded(outcome, deviceFailed(m.external_recheck())),
    ...whenUnavailable(onUnavailable),
  });
};

export const reviewExternalResult = (
  outcome: ExternalClaimConclusion,
  asset: Asset,
) => mapResult(outcome, asset, { kind: "review" });

export const confirmExternalResult = (
  outcome: ExternalClaimConclusion,
  asset: Asset,
  sent: string,
  destination: DestinationAddress,
) => mapResult(outcome, asset, { kind: "confirm", sent, destination });
