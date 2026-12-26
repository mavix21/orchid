import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type { AccountAddress } from "../contract";
import { accountKey, lineKey } from "../stellar/ledger-assets.server";
import {
  type LedgerSnapshot,
  ledgerSnapshot,
} from "../stellar/ledger-snapshot.server";
import { type StellarRpc, sponsoredBy } from "../stellar/ledger.server";
import { usdc } from "../stellar/network";
import {
  commitmentOf,
  openingReserves,
  trustlineReserves,
  unclaimedFundsReserves,
} from "../stellar/sponsored-reserves.server";
import type { ChainUnreachable } from "./chain-errors.server";

export interface SponsorshipCommitment {
  readonly reserves: number;
  readonly fee: bigint;
  readonly source: AccountAddress;
  readonly sequence: bigint;
}

export interface UnreleasedCommitment extends SponsorshipCommitment {
  readonly id: string;
  readonly expiresAt: DateTime.Utc;
  readonly opens: Option.Option<AccountAddress>;
}

export interface SponsorshipCapacity {
  readonly closedAt: DateTime.Utc;
  readonly baseReserve: bigint;
  readonly outstanding: bigint;
  readonly unlocked: bigint;
  readonly feesUnlocked: bigint;
  readonly concluded: ReadonlyArray<string>;
  readonly released: ReadonlyArray<string>;
}

export interface SponsorshipChain {
  readonly sponsoredReserves: {
    readonly opening: number;
    readonly trustline: number;
    readonly unclaimedFunds: number;
  };
  sponsorshipCommitment(envelope: string): SponsorshipCommitment;
  sponsorshipCapacity(
    unreleased: ReadonlyArray<UnreleasedCommitment>,
  ): Effect.Effect<SponsorshipCapacity, ChainUnreachable>;
}

export const ledgerLag = Duration.minutes(1);

export const canSettleAfter =
  ({ accounts, closedAt }: LedgerSnapshot) =>
  ({ source, sequence, reserves, expiresAt }: UnreleasedCommitment) => {
    const used = accounts.get(source)?.account.seqNum;

    const sequenceLeft = used === undefined ? reserves > 0 : used < sequence;

    return sequenceLeft && closedAt * 1000 <= DateTime.toEpochMillis(expiresAt);
  };

export const releasedBy =
  (snapshot: LedgerSnapshot, reserveSponsor: AccountAddress) =>
  (commitment: UnreleasedCommitment) =>
    !canSettleAfter(snapshot)(commitment) &&
    Option.match(commitment.opens, {
      onNone: () => true,
      onSome: (address) => {
        const account = snapshot.accounts.get(address);

        return (
          account !== undefined &&
          (snapshot.lines.has(address) ||
            !sponsoredBy(account.raw, reserveSponsor))
        );
      },
    });

export const sponsorshipChain = (
  rpc: StellarRpc,
  reserveSponsor: AccountAddress,
  feePayer: AccountAddress,
): SponsorshipChain => ({
  sponsoredReserves: {
    opening: openingReserves,
    trustline: trustlineReserves,
    unclaimedFunds: unclaimedFundsReserves,
  },
  sponsorshipCommitment: commitmentOf,
  sponsorshipCapacity: Effect.fn("Chain.sponsorshipCapacity")(
    function* (unreleased) {
      const opening = unreleased.flatMap(({ opens }) => Option.toArray(opens));

      const snapshot = yield* ledgerSnapshot(
        rpc,
        [
          ...[
            reserveSponsor,
            feePayer,
            ...unreleased.map(({ source }) => source),
            ...opening,
          ].map(accountKey),
          ...opening.map((address) => lineKey(address, usdc)),
        ],
        DateTime.toEpochMillis(
          DateTime.subtractDuration(yield* DateTime.now, ledgerLag),
        ) / 1000,
      ).pipe(
        Effect.retry({ times: 5, schedule: Schedule.spaced("300 millis") }),
      );

      const sponsor = yield* snapshot.operating(reserveSponsor);
      const payer = yield* snapshot.operating(feePayer);

      return {
        closedAt: DateTime.makeUnsafe(snapshot.closedAt * 1000),
        baseReserve: snapshot.baseReserve,
        outstanding: sponsor.sponsoring,
        unlocked: sponsor.unlocked,
        feesUnlocked: payer.unlocked,
        concluded: unreleased
          .filter((commitment) => !canSettleAfter(snapshot)(commitment))
          .map(({ id }) => id),
        released: unreleased
          .filter(releasedBy(snapshot, reserveSponsor))
          .map(({ id }) => id),
      };
    },
  ),
});
