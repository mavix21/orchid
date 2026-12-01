import { Database } from "@workspace/db";
import type { AccountAddress, ServiceFailed } from "@workspace/wallet";
import { eq } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { storeUnavailable } from "./connect-store.server";
import { connectedAppOwners } from "./connect-tables.server";

const encodeBytes = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

export class ConnectedAppOwners extends Context.Service<
  ConnectedAppOwners,
  {
    find(
      address: AccountAddress,
    ): Effect.Effect<Option.Option<string>, ServiceFailed>;
    assign(address: AccountAddress): Effect.Effect<string, ServiceFailed>;
  }
>()("@web/connect/ConnectedAppOwners") {
  static readonly layer = Layer.effect(
    ConnectedAppOwners,
    Effect.gen(function* () {
      const db = yield* Database;

      return ConnectedAppOwners.of({
        find: (address) =>
          db
            .select({ owner: connectedAppOwners.owner })
            .from(connectedAppOwners)
            .where(eq(connectedAppOwners.address, address))
            .pipe(
              Effect.map((rows) => Option.fromNullishOr(rows[0]?.owner)),
              storeUnavailable,
            ),
        assign: (address) =>
          db
            .insert(connectedAppOwners)
            .values({
              address,
              owner: encodeBytes(crypto.getRandomValues(new Uint8Array(32))),
            })
            .onConflictDoUpdate({
              target: connectedAppOwners.address,
              set: { address },
            })
            .returning({ owner: connectedAppOwners.owner })
            .pipe(
              Effect.flatMap((rows) => Effect.fromNullishOr(rows[0]?.owner)),
              storeUnavailable,
            ),
      });
    }),
  );
}
