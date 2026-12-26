import { Account, TransactionBuilder } from "@stellar/stellar-sdk";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
import { baseFee, networkPassphrase } from "../stellar/network";
import type { ChainUnreachable } from "./chain-errors.server";
import type { AccountState } from "../stellar/ledger.server";
import type { UnauthorizedAccounts } from "../stellar/signing-authority.server";
import type { OperatingAccount } from "../stellar/signing-keys.server";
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

export interface LinkChain {
  prepareLinkReceive(
    receive: LinkReceive,
  ): Effect.Effect<PreparedLinkReceive | LinkUnclaimable, ChainUnreachable>;
  draftLinkReceive(
    receive: PreparedLinkReceive,
  ): Effect.Effect<SigningRequest, ChainUnreachable | StoreFailure>;
  cleanUpLink(link: AccountAddress): Effect.Effect<boolean, ChainUnreachable>;
}

export const linkChain = (
  reserveSponsor: OperatingAccount,
  feePayer: OperatingAccount,
  unauthorizedAccounts: UnauthorizedAccounts,
  account: (
    address: AccountAddress,
  ) => Effect.Effect<Option.Option<AccountState>, ChainUnreachable>,
  leaseChannel: (
    maxTime: number,
  ) => Effect.Effect<Account, ChainUnreachable | StoreFailure>,
  send: (envelope: string) => Effect.Effect<void>,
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
          minTime,
          maxTime,
        }),
        expiresAt: DateTime.makeUnsafe(maxTime * 1000),
      });
    }),
    cleanUpLink: Effect.fn("Chain.cleanUpLink")(function* (
      link: AccountAddress,
    ) {
      const state = yield* account(link);

      if (Option.isNone(state)) return true;

      const unauthorized = yield* unauthorizedAccounts([
        { address: link, signer: reserveSponsor.signer, threshold: "high" },
        { ...feePayer, threshold: "low" },
      ]);

      if (unauthorized.length > 0) {
        yield* Effect.logWarning(
          "Link cleanup waits for a signer with authority",
          { link, unauthorized },
        );

        return false;
      }

      const { maxTime } = yield* lifetime;

      const merge = draftLinkCleanup(
        new Account(link, state.value.sequence),
        reserveSponsor.address,
        maxTime,
      );

      merge.sign(reserveSponsor.signer);

      const outer = TransactionBuilder.buildFeeBumpTransaction(
        feePayer.address,
        baseFee,
        merge,
        networkPassphrase,
      );

      outer.sign(feePayer.signer);

      yield* send(outer.toXDR());

      return false;
    }),
  };
};
