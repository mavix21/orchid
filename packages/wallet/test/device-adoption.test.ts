import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type AccountAddress,
  ActivityPage,
  Holding,
  NotOpened,
  Profile,
  RequestActivityPage,
  type RequestActivityStep,
} from "../src/contract";
import { makeWalletEffects } from "../src/device/client";
import { makePaymentRequestEffects } from "../src/device/payment-requests";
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

const activityPage = new RequestActivityPage({
  page: new ActivityPage({ entries: [] }),
  paidRequests: [],
});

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
