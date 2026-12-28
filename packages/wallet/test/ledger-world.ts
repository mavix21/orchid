import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AccountAddress,
  Amount,
  type Asset,
  type AssetId,
  HumanCheckRefused,
  baseAsset,
  sameAsset,
} from "../src/contract";
import type { Chain, Sealed, Settlement } from "../src/server/Chain.server";
import type { UnreleasedCommitment } from "../src/server/chain-sponsorship.server";
import { ChainUnreachable } from "../src/server/chain-errors.server";
import { LinkCleanup } from "../src/server/chain-links.server";
import { paymentLifetime } from "../src/policy";
import type { Holdings } from "../src/server/holdings.server";
import { HumanCheck } from "../src/server/HumanCheck.server";
import type { UnclaimedFundsEntry } from "../src/server/unclaimed-funds.server";
import {
  type PendingWork,
  QueueUnavailable,
  WorkQueue,
} from "../src/server/work-queue.server";
import { euroLine } from "./euro-fixtures";

export const passkeyOrigin = "http://localhost:3000";

export interface LedgerAccount {
  readonly sequence: string;
  readonly ledger: number;
  readonly accountSponsored: boolean;
  readonly sponsored: boolean;
  readonly untouched: boolean;
  readonly nativeBalance: bigint;
  readonly balance: Option.Option<Amount>;
}

const fundedSponsor = {
  outstanding: 0n,
  unlocked: 100_000_000_000n,
  feesUnlocked: 100_000_000_000n,
};

interface LedgerView {
  readonly sponsor: typeof fundedSponsor;
  readonly accounts: ReadonlyMap<AccountAddress, LedgerAccount>;
  readonly evidence: ReadonlyMap<string, Settlement>;
  readonly closedAt: DateTime.Utc;
}

export const world = {
  sponsor: { ...fundedSponsor },
  laggingLedger: Option.none<LedgerView>(),
  humanCheckRefused: false,
  accounts: new Map<AccountAddress, LedgerAccount>(),
  evidence: new Map<string, Settlement>(),
  submitted: new Array<Sealed>(),
  submittedCleanups: new Array<LinkCleanup>(),
  queued: new Array<PendingWork>(),
  queueDown: false,
  unmergeable: new Set<AccountAddress>(),
  failSubmit: false,
  ledgerDown: false,
  unreadable: new Set<string>(),
  claimablesDown: false,
  holdings: new Map<AccountAddress, Holdings>(),
  claimables: new Map<string, UnclaimedFundsEntry>(),
  issuers: new Map<AssetId, { readonly authRequired: boolean }>(),
};

export const resetWorld = () => {
  world.sponsor = { ...fundedSponsor };
  world.laggingLedger = Option.none();
  world.accounts.clear();
  world.holdings.clear();
  world.claimables.clear();
  world.issuers.clear();
  world.evidence.clear();
  world.submitted.length = 0;
  world.submittedCleanups.length = 0;
  world.queued.length = 0;
  world.queueDown = false;
  world.unmergeable.clear();
  world.failSubmit = false;
  world.humanCheckRefused = false;
  world.ledgerDown = false;
  world.unreadable.clear();
  world.claimablesDown = false;
};

export const recordingQueue = Layer.succeed(WorkQueue, {
  send: (work) =>
    world.queueDown
      ? Effect.fail(new QueueUnavailable({ cause: new Error("Queue down") }))
      : Effect.sync(() => {
          world.queued.push(work);
        }),
});

export const fakeHumanCheck = Layer.succeed(
  HumanCheck,
  HumanCheck.of({
    verify: () =>
      Effect.succeed(
        world.humanCheckRefused
          ? Option.some(new HumanCheckRefused())
          : Option.none(),
      ),
  }),
);

export const amount = (value: string) => Schema.decodeSync(Amount)(value);

export const accountState = (
  overrides: Partial<LedgerAccount> = {},
): LedgerAccount => ({
  sequence: "1000",
  ledger: 100,
  accountSponsored: true,
  sponsored: true,
  untouched: true,
  nativeBalance: 0n,
  balance: Option.some(amount("50000000")),
  ...overrides,
});

export const holdingsFor = (
  address: AccountAddress,
  overrides: Partial<Holdings> = {},
): Holdings => ({
  sequence: (world.accounts.get(address) ?? accountState()).sequence,
  nativeCapacity: amount("9223372036854775807"),
  nativeTotal: amount(
    (world.accounts.get(address) ?? accountState()).nativeBalance.toString(),
  ),
  reserveSponsor: Option.none(),
  native: amount("0"),
  trustlineSlotsUsed: 2,
  lines: [],
  ...overrides,
});

export const advanceSequence = (address: AccountAddress) => {
  const current = world.accounts.get(address) ?? accountState();

  world.accounts.set(address, {
    ...current,
    sequence: (BigInt(current.sequence) + 1n).toString(),
  });
};

export const holdingsReader =
  <E>(
    account: (
      address: AccountAddress,
    ) => Effect.Effect<Option.Option<LedgerAccount>, E>,
    reserveSponsor: AccountAddress,
  ) =>
  (address: AccountAddress, assets: ReadonlyArray<Asset>) =>
    world.holdings.has(address)
      ? Effect.succeed(Option.fromNullishOr(world.holdings.get(address)))
      : account(address).pipe(
          Effect.map(
            Option.map((state) =>
              holdingsFor(address, {
                reserveSponsor: state.accountSponsored
                  ? Option.some(reserveSponsor)
                  : Option.none(),
                native: amount(state.nativeBalance.toString()),
                trustlineSlotsUsed: 1,
                lines: assets.flatMap((asset) =>
                  sameAsset(asset, baseAsset) && Option.isSome(state.balance)
                    ? [{ ...euroLine(state.balance.value.toString()), asset }]
                    : [],
                ),
              }),
            ),
          ),
        );

export const ledgerDown = () =>
  Effect.fail(new ChainUnreachable({ cause: new Error("Ledger down") }));

export const currentLedger = () => ({
  sponsor: { ...world.sponsor },
  accounts: new Map(world.accounts),
  evidence: new Map(world.evidence),
  closedAt: DateTime.nowUnsafe(),
});

const cleanupEnvelope = /^(G[A-Z2-7]{55})\./;

export const isWorldCleanup = (envelope: string) =>
  cleanupEnvelope.test(envelope);

export const worldChain: Pick<
  Chain["Service"],
  | "issuer"
  | "unclaimedFunds"
  | "sealLinkCleanup"
  | "submitLinkCleanup"
  | "pastExpiry"
  | "sponsoredReserves"
  | "sponsorshipCapacity"
> = {
  issuer: (asset) =>
    Effect.succeed(
      Option.some(world.issuers.get(asset.id) ?? { authRequired: false }),
    ),
  unclaimedFunds: (ids) =>
    Effect.suspend(() =>
      world.claimablesDown
        ? ledgerDown()
        : Effect.succeed(
            ids.flatMap((id) => {
              const entry = world.claimables.get(id);

              return entry ? [entry] : [];
            }),
          ),
    ),
  sealLinkCleanup: (link) =>
    Effect.map(DateTime.now, (now) =>
      world.accounts.has(link)
        ? Option.some(
            new LinkCleanup({
              envelope: `${link}.${crypto.randomUUID()}`,
              expiresAt: DateTime.add(now, { seconds: paymentLifetime }),
            }),
          )
        : Option.none(),
    ),
  submitLinkCleanup: (cleanup) =>
    Effect.sync(() => {
      world.submittedCleanups.push(cleanup);

      const link = Schema.decodeSync(AccountAddress)(
        cleanup.envelope.replace(/\..*$/, ""),
      );

      if (!world.unmergeable.has(link)) world.accounts.delete(link);
    }),
  sponsoredReserves: { opening: 3, trustline: 1, unclaimedFunds: 2 },
  sponsorshipCapacity: Effect.fnUntraced(function* (unreleased) {
    if (world.ledgerDown) return yield* ledgerDown();

    const { sponsor, accounts, evidence, closedAt } = Option.getOrElse(
      world.laggingLedger,
      currentLedger,
    );

    const open = ({ opens }: UnreleasedCommitment) =>
      Option.exists(opens, (address) => {
        const account = accounts.get(address);

        return account !== undefined && Option.isSome(account.balance);
      });

    const concluded = (commitment: UnreleasedCommitment) =>
      open(commitment) ||
      evidence.has(commitment.id) ||
      DateTime.isLessThan(commitment.expiresAt, closedAt);

    const idsOf = (matching: (commitment: UnreleasedCommitment) => boolean) =>
      unreleased.filter(matching).map(({ id }) => id);

    return {
      ...sponsor,
      closedAt,
      baseReserve: 5_000_000n,
      concluded: idsOf(concluded),
      released: idsOf((commitment) =>
        Option.isSome(commitment.opens)
          ? open(commitment)
          : concluded(commitment),
      ),
    };
  }),
  pastExpiry: (sealed) =>
    Effect.map(
      Clock.currentTimeMillis,
      (now) => DateTime.toEpochMillis(sealed.expiresAt) < now,
    ),
};
