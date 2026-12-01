import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  type AccountAddress,
  ActivityPage,
  AddressRecipient,
  Holding,
  NotOpened,
  Offline,
  type Overview,
  PositiveAmount,
  Profile,
  RequestActivityPage,
  type RequestActivityStep,
  TransferId,
  TransferOrder,
  type WalletUnavailable,
  baseAsset,
} from "../src/contract";
import { makeWalletEffects } from "../src/device/client";
import { type WalletPorts, freshReads } from "../src/device/fresh-reads";
import {
  makePaymentRequestEffects,
  newPaymentRequestId,
} from "../src/device/payment-requests";
import {
  DeviceWallet,
  enrolledDeviceWallet,
  memoryKeyStore,
  savedWallet,
  unusedPort,
} from "./device-fixtures";
import { SoftwareAuthenticator } from "./software-authenticator";
import { randomAddress } from "./test-keys";
import { passkeyOrigin } from "./ledger-world";

const passkeys = new SoftwareAuthenticator(passkeyOrigin).passkeys;

const holdingOf = (wallet: DeviceWallet, reserveSponsor: AccountAddress) =>
  new Holding({
    profile: new Profile({
      address: wallet.address,
      username: wallet.username,
    }),
    reserveSponsor: Option.some(reserveSponsor),
    balances: [],
    unclaimedFunds: [],
    latest: Option.none(),
  });

const newActivityPage = () =>
  new RequestActivityPage({
    page: new ActivityPage({ entries: [] }),
    paidRequests: [],
  });

const activityPage = newActivityPage();

const unusedRequests = {
  create: () => Effect.die("Not used by test"),
  read: () => Effect.die("Not used by test"),
  open: () => Effect.die("Not used by test"),
  cancel: () => Effect.die("Not used by test"),
};

it.effect(
  "adopts a prefetched overview for the stored wallet without reading the network and stores its reserve sponsor",
  () =>
    Effect.gen(function* () {
      const wallet = new DeviceWallet({
        ...enrolledDeviceWallet(),
        reserveSponsor: undefined,
      });

      const store = memoryKeyStore(Option.some(wallet));
      const sponsor = randomAddress();
      const prefetched = holdingOf(wallet, sponsor);
      const client = makeWalletEffects(unusedPort(), store, passkeys);

      expect(yield* client.adoptOverview(wallet.address, prefetched)).toBe(
        prefetched,
      );
      expect((yield* savedWallet(store)).reserveSponsor).toBe(sponsor);
    }),
);

it.effect(
  "reads the stored wallet's own overview when the prefetched one is for another address",
  () =>
    Effect.gen(function* () {
      const wallet = enrolledDeviceWallet();
      const other = enrolledDeviceWallet("pedro");
      const read: Array<AccountAddress> = [];

      const port = unusedPort({
        overview: (address) =>
          Effect.sync(() => {
            read.push(address);

            return holdingOf(wallet, randomAddress());
          }),
      });

      const client = makeWalletEffects(
        port,
        memoryKeyStore(Option.some(wallet)),
        passkeys,
      );

      const adopted = yield* client.adoptOverview(
        other.address,
        holdingOf(other, randomAddress()),
      );

      expect(adopted instanceof Holding && adopted.profile.address).toBe(
        wallet.address,
      );
      expect(read).toEqual([wallet.address]);
    }),
);

it.effect("adopts prefetched activity only for the stored wallet", () =>
  Effect.gen(function* () {
    const wallet = enrolledDeviceWallet();
    const read: Array<AccountAddress> = [];
    const ownActivity: RequestActivityStep = new NotOpened({});

    const requests = makePaymentRequestEffects(
      {
        ...unusedRequests,
        activity: (address) =>
          Effect.sync(() => {
            read.push(address);

            return ownActivity;
          }),
      },
      memoryKeyStore(Option.some(wallet)),
    );

    expect(yield* requests.adoptActivity(wallet.address, activityPage)).toBe(
      activityPage,
    );
    expect(read).toEqual([]);
    expect(yield* requests.adoptActivity(randomAddress(), activityPage)).toBe(
      ownActivity,
    );
    expect(read).toEqual([wallet.address]);
  }),
);

interface Ledger {
  overview: Effect.Effect<Overview, WalletUnavailable>;
  activity: Effect.Effect<RequestActivityStep, WalletUnavailable>;
}

const ledgerReads = (wallet: DeviceWallet) => {
  const ledger: Ledger = {
    overview: Effect.succeed(holdingOf(wallet, randomAddress())),
    activity: Effect.succeed(newActivityPage()),
  };

  const moved = () => {
    const overview = holdingOf(wallet, randomAddress());
    const activity = newActivityPage();

    ledger.overview = Effect.succeed(overview);
    ledger.activity = Effect.succeed(activity);

    return { overview, activity };
  };

  return freshReads(
    {
      wallet: unusedPort({
        overview: () => ledger.overview,
        transfer: () => Effect.succeed(new NotOpened({})),
      }),
      requests: {
        ...unusedRequests,
        pay: () => Effect.die("Not used by test"),
        cancel: () => Effect.succeed(new NotOpened({})),
        activity: () => ledger.activity,
      },
    },
    "20 seconds",
  ).pipe(Effect.map((ports) => ({ ledger, moved, ports })));
};

const expectShown = (
  ports: WalletPorts,
  address: AccountAddress,
  expected: { overview: Overview; activity: RequestActivityStep },
) =>
  Effect.gen(function* () {
    expect(yield* ports.wallet.overview(address)).toBe(expected.overview);
    expect(yield* ports.requests.activity(address)).toBe(expected.activity);
  });

const shown = (ports: WalletPorts, address: AccountAddress) =>
  Effect.all({
    overview: ports.wallet.overview(address),
    activity: ports.requests.activity(address),
  });

it.effect(
  "keeps the wallet's holding and first activity page for the freshness window",
  () =>
    Effect.gen(function* () {
      const wallet = enrolledDeviceWallet();
      const { moved, ports } = yield* ledgerReads(wallet);
      const first = yield* shown(ports, wallet.address);
      const latest = moved();

      yield* TestClock.adjust("19 seconds");
      yield* expectShown(ports, wallet.address, first);

      yield* TestClock.adjust("1 second");
      yield* expectShown(ports, wallet.address, latest);
    }),
);

it.effect.each([
  {
    name: "cancels a payment request",
    change: (ports: WalletPorts, wallet: DeviceWallet) =>
      ports.requests.cancel(wallet.address, newPaymentRequestId()),
  },
  {
    name: "submits a transfer",
    change: (ports: WalletPorts, wallet: DeviceWallet) =>
      ports.wallet.transfer(
        new TransferOrder({
          id: Schema.decodeSync(TransferId)(crypto.randomUUID()),
          from: wallet.address,
          to: AddressRecipient.make({ value: randomAddress() }),
          asset: baseAsset,
          amount: Schema.decodeSync(PositiveAmount)("10000000"),
        }),
        Option.none(),
      ),
  },
])("reads the ledger again after the device $name", ({ change }) =>
  Effect.gen(function* () {
    const wallet = enrolledDeviceWallet();
    const { moved, ports } = yield* ledgerReads(wallet);

    yield* shown(ports, wallet.address);

    const latest = moved();

    yield* change(ports, wallet);
    yield* expectShown(ports, wallet.address, latest);
  }),
);

it.effect("never keeps a failed read or another wallet's holding", () =>
  Effect.gen(function* () {
    const wallet = enrolledDeviceWallet();
    const other = enrolledDeviceWallet("pedro");
    const { ledger, moved, ports } = yield* ledgerReads(wallet);

    ledger.overview = Effect.fail(new Offline());
    expect(yield* Effect.flip(ports.wallet.overview(wallet.address))).toEqual(
      new Offline(),
    );

    const { overview } = moved();

    expect(yield* ports.wallet.overview(wallet.address)).toBe(overview);

    const othersHolding = holdingOf(other, randomAddress());

    ledger.overview = Effect.succeed(othersHolding);
    expect(yield* ports.wallet.overview(other.address)).toBe(othersHolding);
  }),
);
