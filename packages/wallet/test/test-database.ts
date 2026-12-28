import { beforeAll, beforeEach } from "@effect/vitest";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import { testDatabase } from "../scripts/test-database";

const database = testDatabase("wallet");

export const dbLayer = database.layer;

let prepared: Promise<void> | undefined;

export function useMigratedDatabase() {
  beforeAll(() => (prepared ??= database.prepare()));

  beforeEach(async () => {
    await Effect.runPromise(
      Database.use((db) =>
        db.execute(
          sql`truncate swaps, asset_orders, trustlines, transfers, usernames, wallets, backups, passkey_challenges, deposits, deposit_cursors, channel_leases, payment_requests, sponsorship_commitments`,
        ),
      ).pipe(Effect.provide(dbLayer)),
    );
  });
}
