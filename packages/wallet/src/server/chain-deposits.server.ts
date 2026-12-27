import { Address, xdr } from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AccountAddress,
  type Asset,
  UnclaimedFundsId,
  needsTrustline,
} from "../contract";
import { depositLedgerScan } from "../policy";
import { assetContract, usdcContract } from "../stellar/network";
import type { ChainUnreachable } from "./chain-errors.server";
import type { StellarRpc } from "../stellar/ledger.server";

export type AssetEvent = Data.TaggedEnum<{
  Payment: {
    readonly eventId: string;
    readonly from: string;
    readonly to: string;
    readonly asset: Asset;
    readonly amount: bigint;
    readonly hash: string;
    readonly closedAt: DateTime.Utc;
  };
  UnclaimedFundsClaim: {
    readonly eventId: string;
    readonly unclaimedFunds: UnclaimedFundsId;
    readonly closedAt: DateTime.Utc;
  };
}>;

export const AssetEvent = Data.taggedEnum<AssetEvent>();

export type EventsStart = Data.TaggedEnum<{
  FromLedger: { readonly ledger: number };
  FromCursor: { readonly cursor: string };
}>;

export const EventsStart = Data.taggedEnum<EventsStart>();

export interface EventsQuery {
  readonly start: EventsStart;
  readonly asset: Asset;
  readonly recipients: Option.Option<ReadonlyArray<AccountAddress>>;
  readonly limit: number;
}

export interface DepositPosition {
  readonly cursor: string;
  readonly ledger: number;
}

export interface EventsPage {
  readonly events: ReadonlyArray<AssetEvent>;
  readonly position: DepositPosition;
  readonly drained: boolean;
  readonly cursorClosedAt: Option.Option<DateTime.Utc>;
}

export interface DepositWindow {
  readonly oldestLedger: number;
  readonly recentLedger: number;
}

export interface DepositChain {
  readonly depositFeed: string;
  readonly recipientsPerRead: number;
  readonly depositWindow: Effect.Effect<DepositWindow, ChainUnreachable>;
  resumeDeposits<E>(
    cursor: Effect.Effect<Option.Option<DepositPosition>, E>,
  ): Effect.Effect<EventsStart, ChainUnreachable | E>;
  assetEvents(query: EventsQuery): Effect.Effect<EventsPage, ChainUnreachable>;
}

const EventCursor = Schema.String.check(Schema.isPattern(/^\d{19}-\d{10}$/u));

const RawAssetEvent = Schema.Struct({
  id: EventCursor,
  ledgerClosedAt: Schema.DateTimeUtcFromString,
  txHash: Schema.String,
  topic: Schema.Array(Schema.String),
  value: Schema.String,
});

type RawAssetEvent = typeof RawAssetEvent.Type;

const RawAssetEvents = Schema.Struct({
  events: Schema.Array(RawAssetEvent),
  cursor: EventCursor,
  latestLedger: Schema.Number,
  latestLedgerCloseTime: Schema.NumberFromString,
});

const RawHealth = Schema.Struct({
  latestLedger: Schema.Number,
  oldestLedger: Schema.Number,
});

const ledgerOfCursor = (cursor: string) =>
  Number(BigInt(cursor.slice(0, 19)) >> 32n);

const symbolTopic = (name: string) => xdr.ScVal.scvSymbol(name).toXDR("base64");

const filtersPerRead = 5;
const topicsPerFilter = 5;

const topicsFor = ({ asset, recipients }: EventsQuery) =>
  Option.match(recipients, {
    onNone: () => ["*"],
    onSome: (addresses) =>
      addresses.map((address) =>
        new Address(address).toScVal().toXDR("base64"),
      ),
  }).flatMap((to) => [
    [symbolTopic("transfer"), "*", to, "*"],
    ...(needsTrustline(asset) ? [[symbolTopic("mint"), to, "*"]] : []),
  ]);

const textOf = (value: xdr.ScVal) =>
  Match.value(value).pipe(
    Match.when({ type: "scvSymbol" }, ({ sym }) => Option.some(sym.toString())),
    Match.when({ type: "scvString" }, ({ str }) => Option.some(str.toString())),
    Match.orElse(() => Option.none<string>()),
  );

const addressOf = (value: xdr.ScVal) =>
  value.type === "scvAddress"
    ? Option.some(Address.fromScAddress(value.address))
    : Option.none();

const amountOf = (value: xdr.ScVal): Option.Option<bigint> => {
  if (value.type === "scvI128")
    return Option.some(value.i128.hi * 2n ** 64n + value.i128.lo);

  if (value.type !== "scvMap") return Option.none();

  const entry = (value.map ?? []).find((candidate) =>
    Option.contains(textOf(candidate.key), "amount"),
  );

  return entry === undefined ? Option.none() : amountOf(entry.val);
};

const unclaimedFundsOf = (address: Address) =>
  Schema.decodeOption(UnclaimedFundsId)(
    `000000${bytesToHex(address.toBuffer())}`,
  );

const assetEventOf = (
  raw: RawAssetEvent,
  asset: Asset,
): Option.Option<AssetEvent> => {
  const topics = raw.topic.map((topic) => xdr.ScVal.fromXDR(topic, "base64"));
  const [kind, ...rest] = topics;

  const sender = Option.gen(function* () {
    const name = yield* Option.flatMap(Option.fromUndefinedOr(kind), textOf);

    if (name === "transfer" && rest.length === 3)
      return {
        from: yield* Option.flatMap(Option.fromUndefinedOr(rest[0]), addressOf),
        to: yield* Option.flatMap(Option.fromUndefinedOr(rest[1]), addressOf),
      };

    if (name === "mint" && rest.length === 2) {
      const asset = yield* Option.flatMap(
        Option.fromUndefinedOr(rest[1]),
        textOf,
      );

      const issuer = asset.split(":")[1];

      return {
        from: yield* Option.map(
          Option.fromUndefinedOr(issuer),
          (value) => new Address(value),
        ),
        to: yield* Option.flatMap(Option.fromUndefinedOr(rest[0]), addressOf),
      };
    }

    return yield* Option.none();
  });

  return Option.flatMap(sender, ({ from, to }): Option.Option<AssetEvent> =>
    from.type === "claimableBalance"
      ? Option.map(unclaimedFundsOf(from), (unclaimedFunds): AssetEvent =>
          AssetEvent.UnclaimedFundsClaim({
            eventId: raw.id,
            unclaimedFunds,
            closedAt: raw.ledgerClosedAt,
          }),
        )
      : Option.map(
          amountOf(xdr.ScVal.fromXDR(raw.value, "base64")),
          (amount): AssetEvent =>
            AssetEvent.Payment({
              eventId: raw.id,
              from: from.toString(),
              to: to.toString(),
              asset,
              amount,
              hash: raw.txHash,
              closedAt: raw.ledgerClosedAt,
            }),
        ),
  );
};

const readable = (
  raw: RawAssetEvent,
  asset: Asset,
): Effect.Effect<Option.Option<AssetEvent>> =>
  Effect.try({
    try: () => assetEventOf(raw, asset),
    catch: (cause) => cause,
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Asset event could not be read", raw.id, cause).pipe(
        Effect.as(Option.none<AssetEvent>()),
      ),
    ),
  );

const resumeDeposits = (rpc: StellarRpc) =>
  Effect.fn("Chain.resumeDeposits")(function* <E>(
    cursor: Effect.Effect<Option.Option<DepositPosition>, E>,
  ) {
    const window = yield* rpc.call("getHealth", {}, RawHealth);
    const stored = yield* cursor;

    if (
      Option.isSome(stored) &&
      stored.value.ledger >= window.oldestLedger &&
      stored.value.ledger <= window.latestLedger
    )
      return EventsStart.FromCursor({ cursor: stored.value.cursor });

    yield* Effect.logWarning(
      "Deposit ingest restarts at the oldest ledger",
      Option.match(stored, {
        onNone: () => ({
          skippedFrom: "never read",
          oldestLedger: window.oldestLedger,
        }),
        onSome: ({ ledger }) => ({
          skippedFrom: ledger,
          oldestLedger: window.oldestLedger,
        }),
      }),
    );

    return EventsStart.FromLedger({ ledger: window.oldestLedger });
  });

const depositWindow = (rpc: StellarRpc) =>
  rpc.call("getHealth", {}, RawHealth).pipe(
    Effect.map(({ oldestLedger, latestLedger }) => ({
      oldestLedger,
      recentLedger: Math.max(
        oldestLedger,
        latestLedger - (depositLedgerScan - 1),
      ),
    })),
  );

export const depositChain = (rpc: StellarRpc): DepositChain => ({
  depositFeed: usdcContract,
  resumeDeposits: resumeDeposits(rpc),
  recipientsPerRead: filtersPerRead * topicsPerFilter,
  depositWindow: depositWindow(rpc),
  assetEvents: Effect.fn("Chain.assetEvents")(function* (query: EventsQuery) {
    const filters = Arr.chunksOf(topicsFor(query), topicsPerFilter).map(
      (topics) => ({
        type: "contract",
        contractIds: [assetContract(query.asset)],
        topics,
      }),
    );

    const reply = yield* rpc.call(
      "getEvents",
      Match.valueTags(query.start, {
        FromLedger: ({ ledger }) => ({
          filters,
          startLedger: ledger,
          pagination: { limit: query.limit },
        }),
        FromCursor: ({ cursor }) => ({
          filters,
          pagination: { limit: query.limit, cursor },
        }),
      }),
      RawAssetEvents,
    );

    const cursorLedger = ledgerOfCursor(reply.cursor);
    const last = reply.events.at(-1);
    const truncated = last !== undefined && last.id === reply.cursor;
    const drained = !truncated && cursorLedger >= reply.latestLedger;

    const events = yield* Effect.forEach(reply.events, (raw) =>
      readable(raw, query.asset),
    );

    return {
      events: events.flatMap((event) =>
        Option.isSome(event) ? [event.value] : [],
      ),
      position: { cursor: reply.cursor, ledger: cursorLedger },
      drained,
      cursorClosedAt: truncated
        ? Option.some(last.ledgerClosedAt)
        : drained
          ? Option.some(DateTime.makeUnsafe(reply.latestLedgerCloseTime * 1000))
          : Option.none(),
    };
  }),
});
