import type {
  ConfirmSwapOutcome,
  FollowSwapOutcome,
  ReviewSwapOutcome,
  SwapReceipt,
} from "@workspace/wallet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { type Answer, DeviceFailure } from "@/send/use-wallet-task";
import { unavailableMessage, whenUnavailable } from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

import { ExchangeAnswer } from "./exchange-step";

const declined = (problem: () => string) => () =>
  ExchangeAnswer.Declined({ problem: problem() });

const kept = (problem: () => string) => () =>
  ExchangeAnswer.Kept({ problem: problem() });

const refusals = {
  NotOpened: declined(m.common_account_activating),
  UnsupportedSwap: declined(m.exchange_unsupported),
  InsufficientFunds: declined(m.exchange_insufficient),
  CannotReceive: declined(m.exchange_cannot_receive),
  ReferenceUnavailable: declined(m.exchange_price_unverified),
  PoorStartingPrice: declined(m.exchange_poor_price),
  NoWallet: declined(m.session_no_wallet),
  UnsupportedDevice: declined(m.device_cannot_read_key),
};

const receiptAnswer = ({ terms, state }: SwapReceipt) =>
  Predicate.isTagged(state, "SwapPending")
    ? ExchangeAnswer.Unresolved({ message: m.exchange_stalled_note() })
    : ExchangeAnswer.Resolved({ terms: Option.some(terms), state });

export const readReview = (answer: Answer<ReviewSwapOutcome>) =>
  answer instanceof DeviceFailure
    ? ExchangeAnswer.Declined({ problem: m.common_device_failed_title() })
    : Match.valueTags(answer, {
        ...refusals,
        SwapDraft: (draft) => ExchangeAnswer.Drafted({ draft }),
        SwapExpired: declined(m.exchange_no_price),
        SwapMismatch: declined(m.exchange_no_price),
        SwapUnavailable: declined(m.exchange_no_price),
        NoSwapPath: declined(m.exchange_no_liquidity),
        DraftRejected: declined(m.exchange_not_verified),
        ...whenUnavailable((failure) =>
          ExchangeAnswer.Declined({ problem: unavailableMessage(failure) }),
        ),
      });

export const readConfirm = (answer: Answer<ConfirmSwapOutcome>) =>
  answer instanceof DeviceFailure
    ? ExchangeAnswer.Unresolved({ message: m.common_device_failed_title() })
    : Match.valueTags(answer, {
        ...refusals,
        SwapReceipt: receiptAnswer,
        SwapExpired: () => ExchangeAnswer.Outdated(),
        SwapMismatch: () => ExchangeAnswer.Outdated(),
        DraftRejected: () => ExchangeAnswer.Outdated(),
        SlotOccupied: declined(m.exchange_busy),
        SponsorshipUnavailable: declined(m.common_unavailable_now),
        PasskeyCancelled: kept(m.exchange_passkey_cancelled),
        PasskeyFailed: kept(m.exchange_passkey_failed),
        WrongCredential: kept(m.exchange_wrong_credential),
        AssertionRejected: kept(m.exchange_assertion_rejected),
        PrfOutputMissing: kept(m.exchange_passkey_unopened),
        CorruptDeviceWallet: declined(m.corrupt_device_wallet),
        ...whenUnavailable((failure) =>
          ExchangeAnswer.Unresolved({ message: unavailableMessage(failure) }),
        ),
      });

const unresolved = (message: () => string) => () =>
  ExchangeAnswer.Unresolved({ message: message() });

export const readFollow = (answer: Answer<FollowSwapOutcome>) =>
  answer instanceof DeviceFailure
    ? ExchangeAnswer.Unresolved({ message: m.common_device_failed_title() })
    : Match.valueTags(answer, {
        SwapReceipt: receiptAnswer,
        SwapExpired: (state) =>
          ExchangeAnswer.Resolved({ terms: Option.none(), state }),
        NoWallet: unresolved(m.session_no_wallet),
        UnsupportedDevice: unresolved(m.device_cannot_read_key),
        ...whenUnavailable((failure) =>
          ExchangeAnswer.Unresolved({ message: unavailableMessage(failure) }),
        ),
      });
