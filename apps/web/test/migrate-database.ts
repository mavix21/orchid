import { Database } from "@workspace/db";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";

import { dbLayer } from "./test-database";

export default () =>
  Effect.runPromise(
    Database.use((db) =>
      migrate(db, {
        migrationsFolder: `${import.meta.dirname}/../../../packages/wallet/drizzle`,
      }),
    ).pipe(Effect.provide(dbLayer)),
  );
