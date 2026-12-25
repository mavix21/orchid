import { createHash } from "node:crypto";
import { Database, databaseLayer } from "@workspace/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";

export const databaseUrl = (name: string) =>
  `postgres://orchid:orchid-local@127.0.0.1:55433/${name}`;

const checkout = createHash("sha256")
  .update(import.meta.dirname)
  .digest("hex")
  .slice(0, 12);

export const testDatabase = (suite: "wallet" | "web") => {
  const name = `${suite}_test_${checkout}`;
  const layer = databaseLayer({ connectionString: databaseUrl(name) });

  const createIfMissing = Effect.gen(function* () {
    const db = yield* Database;

    const existing = yield* db.execute(
      sql`select 1 from pg_database where datname = ${name}`,
    );

    if (existing.rowCount === 0)
      yield* db.execute(sql`create database ${sql.identifier(name)}`);
  }).pipe(
    Effect.provide(
      databaseLayer({ connectionString: databaseUrl("postgres") }),
    ),
  );

  const applyMigrations = Database.use((db) =>
    migrate(db, { migrationsFolder: `${import.meta.dirname}/../drizzle` }),
  ).pipe(Effect.provide(layer));

  return {
    layer,
    prepare: () =>
      Effect.runPromise(createIfMissing.pipe(Effect.andThen(applyMigrations))),
  };
};
