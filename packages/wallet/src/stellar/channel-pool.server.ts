import { Account, Keypair, hash } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../contract";
import { paymentLifetime } from "../policy";
import { ChainUnreachable } from "../server/chain-errors.server";
import { stored } from "../server/store-failure.server";
import { channelLeases } from "../server/tables.server";
import { accountKey, accountsIn, owns } from "./ledger-assets.server";
import type { StellarRpc } from "./ledger.server";

export const channelCount = 8;

const ledgerCloseGrace = 30;

export const channelKeypair = (root: Keypair, index: number) =>
  Keypair.fromRawEd25519Seed(
    hash(
      Buffer.concat([
        root.rawSecretKey(),
        Buffer.from(`orchid channel ${index}`),
      ]),
    ),
  );

export const channelKeypairs = (root: Keypair) =>
  Array.from({ length: channelCount }, (_, index) =>
    channelKeypair(root, index),
  );

export type LeasePurpose =
  | `opening:${AccountAddress}`
  | `link:${AccountAddress}`;

export const leaseChannel = Effect.fn("Chain.leaseChannel")(function* (
  candidates: ReadonlyArray<Account>,
  leasedFor: LeasePurpose,
  leasedUntil: Date,
  legacy: ReadonlyArray<Account> = [],
) {
  const db = yield* Database;

  const leasing = db.transaction((tx) =>
    Effect.gen(function* () {
      yield* tx.execute(
        sql`lock table ${channelLeases} in share row exclusive mode`,
      );

      const leases = yield* tx.select().from(channelLeases);
      const now = new Date(DateTime.toEpochMillis(yield* DateTime.now));

      const leaseOf = (channel: Account) =>
        leases.find(({ address }) => address === channel.accountId());

      const liveLeaseOf = (channel: Account) => {
        const lease = leaseOf(channel);

        return lease && lease.leasedUntil > now ? lease : undefined;
      };

      const reusable = (channel: Account) =>
        leaseOf(channel)?.leasedFor === leasedFor;

      const free = (channel: Account) => {
        const live = liveLeaseOf(channel);

        return !live || live.sequence <= BigInt(channel.sequenceNumber());
      };

      const channel =
        candidates.find(reusable) ??
        legacy.find((held) => reusable(held) && !free(held)) ??
        candidates.find(free);

      if (!channel) return Option.none();

      const live = liveLeaseOf(channel);
      const next = BigInt(channel.sequenceNumber()) + 1n;

      const lease = {
        leasedFor,
        sequence: live && live.sequence > next ? live.sequence : next,
        ...(live && live.leasedUntil >= leasedUntil
          ? { leasedUntil: live.leasedUntil, drafts: live.drafts + 1 }
          : { leasedUntil, drafts: 1 }),
      };

      yield* tx
        .insert(channelLeases)
        .values({ address: channel.accountId(), ...lease })
        .onConflictDoUpdate({ target: channelLeases.address, set: lease });

      return Option.some({
        channel: new Account(
          channel.accountId(),
          (lease.sequence - 1n).toString(),
        ),
        leasedUntil: lease.leasedUntil,
        drafts: lease.drafts,
      });
    }),
  );

  return yield* stored(leasing);
});

export interface ChannelLease {
  readonly channel: Account;
  readonly minTime: number;
  readonly maxTime: number;
}

export const channelPool = (
  channels: ReadonlyArray<Keypair>,
  legacyChannels: ReadonlyArray<Keypair>,
  db: EffectPgDatabase,
  rpc: StellarRpc,
) => {
  const signers = [...channels, ...legacyChannels];

  const addressesOf = (keys: ReadonlyArray<Keypair>) =>
    keys.map((key) => Schema.decodeSync(AccountAddress)(key.publicKey()));

  const addresses = addressesOf(channels);
  const legacyAddresses = addressesOf(legacyChannels);

  return {
    signer: (address: AccountAddress) =>
      Option.fromUndefinedOr(
        signers.find((channel) => channel.publicKey() === address),
      ),
    lease: Effect.fn("Chain.leaseChannelUntil")(function* (
      leasedFor: LeasePurpose,
    ) {
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

      const { entries = [] } = yield* rpc.entries(
        [...addresses, ...legacyAddresses].map(accountKey),
      );

      const accounts = accountsIn(entries);

      const openedAmong = (pool: ReadonlyArray<AccountAddress>) =>
        pool.flatMap((address) =>
          accounts
            .filter(({ accountId }) => owns(address, accountId))
            .map(({ seqNum }) => new Account(address, seqNum.toString())),
        );

      const leased = yield* leaseChannel(
        openedAmong(addresses),
        leasedFor,
        new Date((now + paymentLifetime + ledgerCloseGrace) * 1000),
        openedAmong(legacyAddresses),
      ).pipe(Effect.provideService(Database, db));

      if (Option.isNone(leased))
        return yield* new ChainUnreachable({
          cause: new Error("Every channel is leased"),
        });

      const { channel, leasedUntil, drafts } = leased.value;
      const maxTime = leasedUntil.getTime() / 1000 - ledgerCloseGrace;

      return { channel, minTime: maxTime - paymentLifetime - drafts, maxTime };
    }),
  };
};
