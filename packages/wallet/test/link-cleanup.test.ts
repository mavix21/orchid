import { expect, layer } from "@effect/vitest";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import { CleanUpReceivedLink } from "../src/server/work-queue.server";
import { assertTagged } from "./tagged";
import {
  fundLink,
  accountState,
  addressOf,
  attend,
  fundedWallet,
  sweep,
  useDisposableDatabase,
  walletTestLayer,
  walletWithChain,
  world,
  receiveInto,
} from "./wallet-harness";

useDisposableDatabase();

const receivedLink = Effect.fn(function* (name: string) {
  const funded = yield* fundLink(name);
  const recipient = yield* fundedWallet(`${name}rcv`);
  const receive = yield* receiveInto(funded.wallet, recipient, funded);

  return { address: addressOf(funded.link), receive };
});

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "a cleanup message merges a received link account and retries until it is gone",
      () =>
        Effect.gen(function* () {
          const { address, receive } = yield* receivedLink("cleanup");
          const message = new CleanUpReceivedLink({ id: receive.id });

          expect(world.queued).toContainEqual(message);
          world.accounts.set(address, accountState());
          assertTagged(yield* attend(message), "WorkRetry");
          expect(world.accounts.has(address)).toBe(false);
          assertTagged(yield* attend(message, 2), "WorkFinished");
        }),
    );

    it.effect(
      "a cleanup retry resends the identical signed transaction until the ledger passes its expiry, then waits for signing authority and the fee payer",
      () =>
        Effect.gen(function* () {
          const { address, receive } = yield* receivedLink("resend");
          const message = new CleanUpReceivedLink({ id: receive.id });

          world.unmergeable.add(address);
          world.accounts.set(address, accountState());
          yield* attend(message);

          const submitted = () =>
            world.submittedCleanups.map(({ envelope }) => envelope);

          const [first, ...retries] = submitted();

          expect(retries).toEqual([first]);

          yield* Database.use((db) =>
            db.execute(
              sql`update asset_orders set "linkCleanupExpiresAt" = "linkCleanupExpiresAt" - interval '1 hour' where id = ${receive.id}`,
            ),
          );

          yield* attend(message, 2).pipe(
            Effect.provide(
              walletWithChain(() => ({
                pastExpiry: () => Effect.succeed(false),
              })),
            ),
          );
          expect(submitted()).toEqual([first, first, first]);

          assertTagged(
            yield* attend(message, 3).pipe(
              Effect.provide(
                walletWithChain(() => ({
                  sealLinkCleanup: () => Effect.succeedNone,
                })),
              ),
            ),
            "WorkRetry",
          );
          expect(submitted()).toEqual([first, first, first]);

          const { feesUnlocked } = world.sponsor;

          world.sponsor.feesUnlocked = 0n;
          assertTagged(yield* attend(message, 4), "WorkRetry");
          assertTagged(yield* attend(message, 5), "WorkRetry");
          expect(submitted()).toEqual([first, first, first]);

          world.sponsor.feesUnlocked = feesUnlocked;
          yield* attend(message, 6);
          expect(submitted().at(-1)).not.toBe(first);
        }),
    );

    it.effect(
      "a received link that cannot be merged does not block the cleanup of newer links",
      () =>
        Effect.gen(function* () {
          const stuck = yield* Effect.forEach(
            ["blockedone", "blockedtwo", "blockedthree", "blockedfour"],
            (name) =>
              Effect.gen(function* () {
                const { address } = yield* receivedLink(name);

                world.unmergeable.add(address);
                world.accounts.set(address, accountState());

                return address;
              }),
          );

          const { address: newest } = yield* receivedLink("blockedfive");

          world.accounts.set(newest, accountState());
          yield* sweep;

          expect(world.accounts.has(newest)).toBe(false);

          for (const address of stuck)
            expect(world.accounts.has(address)).toBe(true);
        }),
    );
  },
);
