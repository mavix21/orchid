import { Account } from "@stellar/stellar-sdk";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AccountAddress,
  type Asset,
  type UnclaimedFundsId,
  type DestinationAddress,
  LinkUnclaimable,
  type PaymentMemo,
  type PositiveAmount,
  SigningRequest,
} from "../contract";
import { draftLinkCleanup, draftLinkReceive } from "../stellar/link-receive";
import { paymentLifetime } from "../policy";
import type { StroopsPerOperation } from "../stellar/fee-bids.server";
import { sealFeeBump } from "../stellar/fee-bump.server";
import type { ChainUnreachable } from "./chain-errors.server";
import type { AccountState } from "../stellar/ledger.server";
import type {
  MissingAuthorities,
  RequiredAuthority,
} from "../stellar/signing-authority.server";
import type {
  LinkCleanupKeys,
  OperatingAccount,
} from "../stellar/signing-keys.server";
import type { StoreFailure } from "./store-failure.server";

export interface LinkReceive {
  readonly link: AccountAddress;
  readonly destination: DestinationAddress;
  readonly unclaimedFunds: UnclaimedFundsId;
  readonly asset: Asset;
  readonly amount: PositiveAmount;
  readonly memo?: PaymentMemo;
}

export interface PreparedLinkReceive extends LinkReceive {
  readonly createsLinkAccount: boolean;
}

export class LinkCleanup extends Schema.Class<LinkCleanup>("LinkCleanup")({
  envelope: Schema.String,
  expiresAt: Schema.DateTimeUtcFromString,
}) {}

export interface LinkChain {
  prepareLinkReceive(
    receive: LinkReceive,
  ): Effect.Effect<PreparedLinkReceive | LinkUnclaimable, ChainUnreachable>;
  draftLinkReceive(
    receive: PreparedLinkReceive,
  ): Effect.Effect<SigningRequest, ChainUnreachable | StoreFailure>;
  sealLinkCleanup(
    link: AccountAddress,
  ): Effect.Effect<Option.Option<LinkCleanup>, ChainUnreachable>;
  submitLinkCleanup(cleanup: LinkCleanup): Effect.Effect<void>;
}

export const linkChain = (
  reserveSponsor: OperatingAccount,
  feePayer: OperatingAccount,
  linkCleanup: LinkCleanupKeys,
  authoritiesMissing: MissingAuthorities,
  account: (
    address: AccountAddress,
  ) => Effect.Effect<Option.Option<AccountState>, ChainUnreachable>,
  leaseChannel: (
    maxTime: number,
  ) => Effect.Effect<Account, ChainUnreachable | StoreFailure>,
  send: (envelope: string) => Effect.Effect<void>,
  feeBid: Effect.Effect<StroopsPerOperation>,
): LinkChain => {
  const lifetime = Effect.map(Clock.currentTimeMillis, (now) => {
    const minTime = Math.floor(now / 1000);

    return { minTime, maxTime: minTime + paymentLifetime };
  });

  return {
    prepareLinkReceive: Effect.fn("Chain.prepareLinkReceive")(function* (
      receive: LinkReceive,
    ) {
      const state = yield* account(receive.link);

      return Option.exists(state, ({ untouched }) => !untouched)
        ? new LinkUnclaimable({ reason: "link_account_unexpected" })
        : { ...receive, createsLinkAccount: Option.isNone(state) };
    }),
    draftLinkReceive: Effect.fn("Chain.draftLinkReceive")(function* (
      receive: PreparedLinkReceive,
    ) {
      const { minTime, maxTime } = yield* lifetime;

      return new SigningRequest({
        envelope: draftLinkReceive({
          ...receive,
          channel: yield* leaseChannel(maxTime),
          reserveSponsor: reserveSponsor.address,
          cleanupSigner: linkCleanup.signerAddress,
          cleanupFallback: linkCleanup.fallbackAddress,
          minTime,
          maxTime,
        }),
        expiresAt: DateTime.makeUnsafe(maxTime * 1000),
      });
    }),
    sealLinkCleanup: Effect.fn("Chain.sealLinkCleanup")(function* (
      link: AccountAddress,
    ) {
      const state = yield* account(link);

      if (Option.isNone(state)) return Option.none();

      const feeAuthority: RequiredAuthority = { ...feePayer, threshold: "low" };

      const mergeAuthorities = [linkCleanup.signer, reserveSponsor.signer].map(
        (signer): RequiredAuthority => ({
          address: link,
          signer,
          threshold: "high",
        }),
      );

      const missing = yield* authoritiesMissing([
        feeAuthority,
        ...mergeAuthorities,
      ]);

      const merging = mergeAuthorities.find(
        (authority) => !missing.includes(authority),
      );

      if (merging === undefined || missing.includes(feeAuthority)) {
        yield* Effect.logWarning(
          "Link cleanup waits for a signer with authority",
          {
            link,
            missing: missing.map(({ address, signer }) => ({
              account: address,
              signer: signer.publicKey(),
            })),
          },
        );

        return Option.none();
      }

      const bid = yield* feeBid;
      const { maxTime } = yield* lifetime;

      const merge = draftLinkCleanup(
        new Account(link, state.value.sequence),
        reserveSponsor.address,
        maxTime,
      );

      merge.sign(merging.signer);

      return Option.some(
        new LinkCleanup({
          envelope: sealFeeBump(merge, feePayer, bid).envelope,
          expiresAt: DateTime.makeUnsafe(maxTime * 1000),
        }),
      );
    }),
    submitLinkCleanup: ({ envelope }) => send(envelope),
  };
};
