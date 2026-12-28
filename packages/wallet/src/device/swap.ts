import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  SigningRequest,
  baseAsset,
  nativeAsset,
  sameAsset,
  precisionOf,
  type UnsignedEnvelope,
} from "../contract";
import {
  SwapTerms,
  sameSwapTerms,
  swapLifetime,
  swapMinimum,
} from "../contract/swap";
import { matchesSwap, network } from "../device-network";
import { approvalMargin } from "../policy";
import { type SealedDevice, sameSeal } from "./key-store";
import { clockAllowance } from "./transfer-drafts";
import { DraftRejected, NoWallet } from "./outcomes";
import {
  approveReviewed,
  signWithPhrase,
  Reserved,
  Signature,
} from "./reviewed-approval";

export interface SwapReview {
  readonly terms: SwapTerms;
  readonly currentSequence: string;
  readonly envelope: UnsignedEnvelope;
}

const supported = (terms: SwapTerms) =>
  Schema.is(SwapTerms)(terms) &&
  terms.network === network &&
  ((sameAsset(terms.source, nativeAsset) &&
    sameAsset(terms.destination, baseAsset)) ||
    (sameAsset(terms.source, baseAsset) &&
      sameAsset(terms.destination, nativeAsset))) &&
  terms.netOutput <= precisionOf(terms.destination).maximum &&
  terms.minimum === swapMinimum(terms.netOutput) &&
  terms.commission === 0n &&
  terms.networkFeePaidByHolder === 0n;

export const approveSwap = (
  device: SealedDevice,
  shown: SwapReview,
  currentReview: () => SwapReview | undefined,
) =>
  Effect.gen(function* () {
    const { terms, currentSequence, envelope } = structuredClone(shown);

    const expiresAt = DateTime.make(terms.maxTime * 1000);

    if (
      Option.isNone(expiresAt) ||
      !supported(terms) ||
      !matchesSwap(terms, currentSequence, envelope)
    )
      return new DraftRejected();

    const installed = yield* device.store.readSealed();

    if (Option.isNone(installed)) return new NoWallet();

    const record = installed.value;

    const holds = () =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const current = currentReview();
        const remaining = terms.maxTime * 1000 - now;

        return (
          current !== undefined &&
          current.currentSequence === currentSequence &&
          current.envelope === envelope &&
          sameSwapTerms(terms, current.terms) &&
          record.public.address === terms.wallet &&
          remaining >= approvalMargin * 1000 &&
          remaining <= (swapLifetime + clockAllowance) * 1000
        );
      });

    return yield* approveReviewed(device, {
      record,
      request: new SigningRequest({
        envelope,
        expiresAt: expiresAt.value,
      }),
      holds,
      sign: signWithPhrase,
      reserve: () => Effect.succeed(new Reserved({ reservation: undefined })),
      unreserve: () => Effect.void,
      release: (approval) =>
        Effect.gen(function* () {
          const latest = yield* device.store.readSealed();

          if (Option.isNone(latest)) return new NoWallet();

          if (
            !sameSeal(latest.value, terms.wallet, record) ||
            !(yield* holds())
          )
            return new DraftRejected();

          return new Signature({ approval });
        }),
    });
  });
