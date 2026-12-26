import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type { AccountAddress } from "../contract";
import { accountKey, lineKey } from "../stellar/ledger-assets.server";
import { ledgerSnapshot } from "../stellar/ledger-snapshot.server";
import { type StellarRpc, sponsoredBy } from "../stellar/ledger.server";
import { usdc } from "../stellar/network";
import {
  commitmentOf,
  openingReserves,
  trustlineReserves,
  unclaimedFundsReserves,
} from "../stellar/sponsored-reserves.server";
import type { ChainUnreachable } from "./chain-errors.server";
import type { Sealed } from "./chain-settlement.server";

export interface SponsorshipCommitment {
  readonly reserves: number;
  readonly fee: bigint;
  readonly source: AccountAddress;
  readonly sequence: bigint;
}

export interface UnreleasedCommitment {
  readonly hash: string;
  readonly source: AccountAddress;
  readonly sequence: bigint;
  readonly expiresAt: DateTime.Utc;
  readonly opens: Option.Option<AccountAddress>;
}

export interface SponsorshipCapacity {
  readonly closedAt: DateTime.Utc;
  readonly baseReserve: bigint;
  readonly outstanding: bigint;
  readonly unlocked: bigint;
  readonly feesUnlocked: bigint;
  readonly released: ReadonlyArray<string>;
}

export interface SponsorshipChain {
  readonly sponsoredReserves: {
    readonly opening: number;
    readonly trustline: number;
    readonly unclaimedFunds: number;
  };
  sponsorshipCommitment(sealed: Sealed): SponsorshipCommitment;
  sponsorshipCapacity(
    unreleased: ReadonlyArray<UnreleasedCommitment>,
  ): Effect.Effect<SponsorshipCapacity, ChainUnreachable>;
}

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
  sponsorshipCommitment: ({ envelope }) => commitmentOf(envelope),
  sponsorshipCapacity: Effect.fn("Chain.sponsorshipCapacity")(
    function* (unreleased) {
      const opening = unreleased.flatMap(({ opens }) => Option.toArray(opens));

      const { closedAt, baseReserve, accounts, lines, operating } =
        yield* ledgerSnapshot(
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
          0,
        ).pipe(
          Effect.retry({ times: 5, schedule: Schedule.spaced("300 millis") }),
        );

      const sponsor = yield* operating(reserveSponsor);
      const payer = yield* operating(feePayer);

      const neverOpensAgain = (address: AccountAddress) => {
        const account = accounts.get(address);

        return (
          account !== undefined &&
          (lines.has(address) || !sponsoredBy(account.raw, reserveSponsor))
        );
      };

      const cannotSettleLater = ({
        source,
        sequence,
        expiresAt,
      }: UnreleasedCommitment) => {
        const used = accounts.get(source)?.account.seqNum;

        return (
          (used !== undefined && used >= sequence) ||
          closedAt * 1000 > DateTime.toEpochMillis(expiresAt)
        );
      };

      return {
        closedAt: DateTime.makeUnsafe(closedAt * 1000),
        baseReserve,
        outstanding: sponsor.sponsoring,
        unlocked: sponsor.unlocked,
        feesUnlocked: payer.unlocked,
        released: unreleased
          .filter((commitment) =>
            Option.match(commitment.opens, {
              onNone: () => cannotSettleLater(commitment),
              onSome: neverOpensAgain,
            }),
          )
          .map(({ hash }) => hash),
      };
    },
  ),
});
