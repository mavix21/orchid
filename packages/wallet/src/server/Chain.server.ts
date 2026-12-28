import {
  Account,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import * as Data from "effect/Data";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { Database } from "@workspace/db";
import { matchesSwap } from "../stellar/swap";
import type { SwapTerms } from "../contract/swap";
import { addressRules } from "../address-rules";
import {
  AccountAddress,
  DestinationAddress,
  Approval,
  type Asset,
  OpeningDraft,
  PaymentMemo,
  PositiveAmount,
  SigningRequest,
} from "../contract";
import { baseAccountOf } from "../stellar/destination";
import {
  type EnvelopeFacts,
  draftOpening,
  draftPayment,
  readEnvelope,
} from "../stellar/envelopes";
import { approvalMargin, paymentLifetime } from "../policy";
import { networkPassphrase, usdc } from "../stellar/network";
import { feeBids } from "../stellar/fee-bids.server";
import { sealFeeBump } from "../stellar/fee-bump.server";
import { type AccountChain, accountChain } from "./chain-accounts.server";
import { type AssetChain, assetChain } from "./chain-assets.server";
import {
  type DestinationChain,
  destinationChain,
} from "./chain-destinations.server";
import { type DraftChain, draftChain } from "./chain-drafts.server";
import { channelPool } from "../stellar/channel-pool.server";
import { type LinkChain, linkChain } from "./chain-links.server";
import { type DepositChain, depositChain } from "./chain-deposits.server";
import {
  type SponsorshipChain,
  sponsorshipChain,
} from "./chain-sponsorship.server";
import { ChainUnreachable } from "./chain-errors.server";
import { accountFromEntries, stellarRpc } from "../stellar/ledger.server";
import { missingAuthorities } from "../stellar/signing-authority.server";
import { signingKeys } from "../stellar/signing-keys.server";
import { accountKey, lineKey } from "../stellar/ledger-assets.server";

export { ChainUnreachable } from "./chain-errors.server";

export type { AccountStanding } from "./chain-accounts.server";

export { MemoRule } from "./chain-destinations.server";

export { DraftPurpose } from "./chain-drafts.server";

export { LinkCleanup, type LinkReceive } from "./chain-links.server";

import { memoRequirementFor } from "../stellar/exchange-memos.server";
import { validateRpcUrl } from "./rpc-settings.server";
import {
  WalletSettings,
  defaultRpcTimeout,
  rpcReadConcurrency,
} from "./settings.server";
import type { StoreFailure } from "./store-failure.server";

import {
  RawTransactionLookup,
  Sealed,
  type Settlement,
  resolveSettlement,
  resultCode,
} from "./chain-settlement.server";

export {
  Applied,
  Expired,
  Rejected,
  Sealed,
  Undecided,
  resolveSettlement,
} from "./chain-settlement.server";

export type { Settlement, SettlementReader } from "./chain-settlement.server";

export class ApprovalInvalid extends Schema.TaggedError<ApprovalInvalid>()(
  "ApprovalInvalid",
  {},
) {}

export const ifApproved = (
  sealing: Effect.Effect<Sealed, ApprovalInvalid | ChainUnreachable>,
): Effect.Effect<Option.Option<Sealed>, ChainUnreachable> =>
  sealing.pipe(
    Effect.asSome,
    Effect.catchTag("ApprovalInvalid", () => Effect.succeedNone),
  );

export class SigningAuthorityMissing extends Schema.TaggedError<SigningAuthorityMissing>()(
  "SigningAuthorityMissing",
  { accounts: Schema.Array(AccountAddress) },
) {}

export class SubmissionRejected extends Schema.TaggedError<SubmissionRejected>()(
  "SubmissionRejected",
  {
    code: Schema.optional(Schema.String),
  },
) {}

const RawSendTransaction = Schema.Union([
  Schema.Struct({ status: Schema.Literal("PENDING") }),
  Schema.Struct({ status: Schema.Literal("DUPLICATE") }),
  Schema.Struct({ status: Schema.Literal("TRY_AGAIN_LATER") }),
  Schema.Struct({
    status: Schema.Literal("ERROR"),
    errorResultXdr: Schema.optional(Schema.String),
  }),
]);

class SwapFacts extends Data.TaggedClass("SwapFacts")<{
  readonly maxTime: number;
}> {}

interface SwapBinding {
  readonly terms: SwapTerms;
  readonly currentSequence: string;
}

export class Chain extends Context.Service<
  Chain,
  AccountChain &
    AssetChain &
    DestinationChain &
    DraftChain &
    LinkChain &
    DepositChain &
    SponsorshipChain & {
      validAddress(address: DestinationAddress): boolean;
      pastExpiry(
        signed: Pick<Sealed, "expiresAt">,
      ): Effect.Effect<boolean, ChainUnreachable>;
      draftOpening(
        address: AccountAddress,
      ): Effect.Effect<OpeningDraft, ChainUnreachable | StoreFailure>;
      draftPayment(
        from: AccountAddress,
        to: DestinationAddress,
        asset: Asset,
        amount: PositiveAmount,
        memo?: PaymentMemo,
      ): Effect.Effect<SigningRequest, ChainUnreachable>;
      seal(
        request: SigningRequest,
        approval: Approval,
        holder: AccountAddress,
        swap?: SwapBinding,
      ): Effect.Effect<Sealed, ApprovalInvalid | ChainUnreachable>;
      submit(
        sealed: Sealed,
      ): Effect.Effect<void, ChainUnreachable | SubmissionRejected>;
      settlement(sealed: Sealed): Effect.Effect<Settlement, ChainUnreachable>;
    }
>()("@workspace/wallet/server/Chain") {
  static readonly layer = Layer.effect(
    Chain,
    Effect.gen(function* () {
      const settings = yield* WalletSettings;
      const rpcUrl = yield* validateRpcUrl(settings.rpcUrl);

      const rpc = stellarRpc(
        yield* HttpClient.HttpClient,
        rpcUrl,
        defaultRpcTimeout,
      );

      const feeBid = yield* feeBids(rpc, rpcUrl);

      const {
        reserveSponsor,
        feePayer,
        linkCleanup,
        channels: channelKeys,
        legacyChannels,
      } = yield* signingKeys;

      const sponsorAddress = reserveSponsor.address;
      const authoritiesMissing = missingAuthorities(rpc);

      const account = Effect.fn("Chain.account")(function* (
        address: AccountAddress,
      ) {
        const response = yield* rpc.entries([
          accountKey(address),
          lineKey(address, usdc),
        ]);

        return accountFromEntries(
          response.entries ?? [],
          response.latestLedger,
          sponsorAddress,
        );
      });

      const channels = channelPool(
        channelKeys,
        legacyChannels,
        yield* Database,
        rpc,
      );

      const source = Effect.fn("Chain.source")(function* (
        address: AccountAddress,
      ) {
        const state = yield* account(address);

        if (Option.isNone(state))
          return yield* Effect.die(new Error("Account does not exist"));

        return new Account(address, state.value.sequence);
      });

      const request = (envelope: SigningRequest["envelope"], maxTime: number) =>
        new SigningRequest({
          envelope,
          expiresAt: DateTime.makeUnsafe(maxTime * 1000),
        });

      const draftOpen = Effect.fn("Chain.draftOpening")(function* (
        address: AccountAddress,
      ) {
        const [lease, current] = yield* Effect.all(
          [channels.lease(`opening:${address}`), account(address)],
          { concurrency: rpcReadConcurrency },
        );

        return new OpeningDraft({
          request: request(
            draftOpening({
              ...lease,
              reserveSponsor: sponsorAddress,
              address,
              createAccount: Option.isNone(current),
            }),
            lease.maxTime,
          ),
        });
      });

      const draftPay = Effect.fn("Chain.draftPayment")(function* (
        from: AccountAddress,
        to: DestinationAddress,
        asset: Asset,
        amount: PositiveAmount,
        memo?: PaymentMemo,
      ) {
        const holder = yield* source(from);
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

        return request(
          draftPayment({
            source: holder,
            to,
            asset,
            amount,
            memo,
            minTime: now,
            maxTime: now + paymentLifetime,
          }),
          now + paymentLifetime,
        );
      });

      const timeToSubmit = (signingRequest: SigningRequest, now: number) =>
        DateTime.toEpochMillis(signingRequest.expiresAt) >=
        now + approvalMargin * 1000;

      const approved = (
        signingRequest: SigningRequest,
        approval: Approval,
        holder: AccountAddress,
        swap?: SwapBinding,
      ) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            Effect.try({
              try: () => {
                const facts: Option.Option<EnvelopeFacts | SwapFacts> = swap
                  ? Option.liftPredicate(
                      swap.terms,
                      (terms) =>
                        terms.wallet === holder &&
                        matchesSwap(
                          terms,
                          swap.currentSequence,
                          signingRequest.envelope,
                        ),
                    ).pipe(
                      Option.map(
                        (terms) => new SwapFacts({ maxTime: terms.maxTime }),
                      ),
                    )
                  : readEnvelope(signingRequest.envelope);

                if (Option.isNone(facts)) throw new Error("Invalid layout");

                const permitted = Match.valueTags(facts.value, {
                  SwapFacts: () => true,
                  OpeningFacts: (f) =>
                    f.address === holder &&
                    f.reserveSponsor === sponsorAddress &&
                    Option.isSome(channels.signer(f.channel)),
                  PaymentFacts: (f) => f.from === holder,
                  TrustlineFacts: (f) =>
                    f.address === holder && f.reserveSponsor === sponsorAddress,
                  TrustlineRemovalFacts: (f) => f.address === holder,
                  ClaimableFacts: (f) =>
                    f.from === holder && f.reserveSponsor === sponsorAddress,
                  PaymentLinkFacts: (f) =>
                    f.from === holder && f.reserveSponsor === sponsorAddress,
                  ClaimFacts: (f) =>
                    f.address === holder &&
                    (!f.reserveSponsor || f.reserveSponsor === sponsorAddress),
                  LinkReceiveFacts: (f) =>
                    f.link === holder &&
                    baseAccountOf(f.destination) !== holder &&
                    Option.isSome(channels.signer(f.channel)) &&
                    f.reserveSponsor === sponsorAddress &&
                    f.cleanupSigner === linkCleanup.signerAddress &&
                    f.cleanupFallback === linkCleanup.fallbackAddress,
                });

                const sponsoring = Match.valueTags(facts.value, {
                  SwapFacts: () => false,
                  OpeningFacts: () => true,
                  PaymentFacts: () => false,
                  TrustlineFacts: () => true,
                  TrustlineRemovalFacts: () => false,
                  ClaimableFacts: () => true,
                  PaymentLinkFacts: () => true,
                  ClaimFacts: (f) => f.reserveSponsor !== undefined,
                  LinkReceiveFacts: () => true,
                });

                if (
                  !permitted ||
                  facts.value.maxTime * 1000 !==
                    DateTime.toEpochMillis(signingRequest.expiresAt) ||
                  !timeToSubmit(signingRequest, now)
                )
                  throw new Error("Invalid or stale approval");

                const inner = TransactionBuilder.fromXDR(
                  signingRequest.envelope,
                  networkPassphrase,
                );

                if (!(inner instanceof Transaction))
                  throw new Error("Inner transaction required");

                inner.addSignature(
                  holder,
                  btoa(String.fromCharCode(...approval.signature)),
                );

                return { facts: facts.value, inner, sponsoring };
              },
              catch: () => new ApprovalInvalid(),
            }),
          ),
        );

      const seal = Effect.fn("Chain.seal")(function* (
        signingRequest: SigningRequest,
        approval: Approval,
        holder: AccountAddress,
        swap?: SwapBinding,
      ) {
        const { facts, inner, sponsoring } = yield* approved(
          signingRequest,
          approval,
          holder,
          swap,
        );

        const [missing, bid] = yield* Effect.all(
          [
            authoritiesMissing([
              { ...feePayer, threshold: "low" },
              ...(sponsoring
                ? [{ ...reserveSponsor, threshold: "medium" as const }]
                : []),
            ]),
            feeBid,
          ],
          { concurrency: rpcReadConcurrency },
        );

        if (missing.length > 0)
          return yield* Effect.die(
            new SigningAuthorityMissing({
              accounts: missing.map(({ address }) => address),
            }),
          );

        if (!timeToSubmit(signingRequest, yield* Clock.currentTimeMillis))
          return yield* new ApprovalInvalid();

        if (sponsoring) inner.sign(reserveSponsor.signer);

        const channel =
          Predicate.isTagged(facts, "OpeningFacts") ||
          Predicate.isTagged(facts, "LinkReceiveFacts")
            ? channels.signer(facts.channel)
            : Option.none();

        if (Option.isSome(channel)) inner.sign(channel.value);

        return new Sealed({
          ...sealFeeBump(inner, feePayer, bid),
          expiresAt: signingRequest.expiresAt,
        });
      });

      const send = (envelope: string) =>
        rpc.call(
          "sendTransaction",
          { transaction: envelope },
          RawSendTransaction,
        );

      const submit = (sealed: Sealed) =>
        send(sealed.envelope).pipe(
          Effect.flatMap((reply) =>
            Match.value(reply).pipe(
              Match.when({ status: "PENDING" }, () => Effect.void),
              Match.when({ status: "DUPLICATE" }, () => Effect.void),
              Match.when({ status: "TRY_AGAIN_LATER" }, () =>
                Effect.fail(
                  new ChainUnreachable({
                    cause: new Error(
                      "Stellar RPC sendTransaction returned TRY_AGAIN_LATER",
                    ),
                  }),
                ),
              ),
              Match.when({ status: "ERROR" }, ({ errorResultXdr }) =>
                Effect.fail(
                  errorResultXdr === undefined
                    ? new SubmissionRejected({})
                    : new SubmissionRejected({
                        code: resultCode(
                          xdr.TransactionResult.fromXDR(
                            errorResultXdr,
                            "base64",
                          ),
                        ),
                      }),
                ),
              ),
              Match.exhaustive,
            ),
          ),
        );

      const transaction = (hash: string) =>
        rpc.call("getTransaction", { hash }, RawTransactionLookup);

      const settlement = (sealed: Sealed) =>
        resolveSettlement(sealed, { transaction, account });

      const pastExpiry = ({ expiresAt }: Pick<Sealed, "expiresAt">) =>
        rpc
          .call(
            "getLatestLedger",
            {},
            Schema.Struct({ closeTime: Schema.NumberFromString }),
          )
          .pipe(
            Effect.map(
              ({ closeTime }) =>
                closeTime * 1000 > DateTime.toEpochMillis(expiresAt),
            ),
          );

      const assets = assetChain(rpc, sponsorAddress, source);

      const links = linkChain(
        reserveSponsor,
        feePayer,
        linkCleanup,
        authoritiesMissing,
        account,
        (link) => channels.lease(`link:${link}`),
        (envelope) => send(envelope).pipe(Effect.ignore),
        feeBid,
      );

      return Chain.of({
        ...accountChain(account),
        ...assets,
        ...destinationChain(assets.holdings, (address) =>
          memoRequirementFor(rpc, address),
        ),
        ...draftChain(account, linkCleanup),
        ...depositChain(rpc),
        ...sponsorshipChain(rpc, sponsorAddress, feePayer.address),
        validAddress: addressRules.hasValidChecksum,
        pastExpiry,
        draftOpening: draftOpen,
        draftPayment: draftPay,
        ...links,
        seal,
        submit,
        settlement,
      });
    }),
  );
}
