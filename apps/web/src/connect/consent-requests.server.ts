import { Database } from "@workspace/db";
import type { PasskeyChallenge, ServiceFailed } from "@workspace/wallet";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { storeUnavailable } from "./connect-store.server";
import { consentRequests } from "./connect-tables.server";
import type { ConsentHandle } from "./consent-steps";

const encoder = new TextEncoder();

const encodeBytes = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const hashOf = (handle: ConsentHandle) =>
  Effect.promise(() =>
    crypto.subtle.digest("SHA-256", encoder.encode(handle)),
  ).pipe(Effect.map((digest) => encodeBytes(new Uint8Array(digest))));

const now = sql`now()`;

export class ConsentRequests extends Context.Service<
  ConsentRequests,
  {
    open(handle: ConsentHandle): Effect.Effect<void, ServiceFailed>;
    challenge(
      handle: ConsentHandle,
      challenge: PasskeyChallenge,
    ): Effect.Effect<boolean, ServiceFailed>;
    approve(
      handle: ConsentHandle,
      challenge: PasskeyChallenge,
    ): Effect.Effect<boolean, ServiceFailed>;
    deny(handle: ConsentHandle): Effect.Effect<boolean, ServiceFailed>;
  }
>()("@web/connect/ConsentRequests") {
  static readonly layer = Layer.effect(
    ConsentRequests,
    Effect.gen(function* () {
      const db = yield* Database;

      const current = (handleHash: string) =>
        and(
          eq(consentRequests.handleHash, handleHash),
          gt(consentRequests.expiresAt, now),
        );

      return ConsentRequests.of({
        open: (handle) =>
          Effect.gen(function* () {
            const handleHash = yield* hashOf(handle);

            yield* db
              .delete(consentRequests)
              .where(lte(consentRequests.expiresAt, now));

            yield* db.insert(consentRequests).values({
              handleHash,
              expiresAt: sql`now() + interval '10 minutes'`,
            });
          }).pipe(storeUnavailable),
        challenge: (handle, challenge) =>
          Effect.gen(function* () {
            const bound = yield* db
              .update(consentRequests)
              .set({ challenge })
              .where(current(yield* hashOf(handle)))
              .returning({ handleHash: consentRequests.handleHash });

            return bound.length > 0;
          }).pipe(storeUnavailable),
        approve: (handle, challenge) =>
          Effect.gen(function* () {
            const approved = yield* db
              .delete(consentRequests)
              .where(
                and(
                  current(yield* hashOf(handle)),
                  eq(consentRequests.challenge, challenge),
                ),
              )
              .returning({ handleHash: consentRequests.handleHash });

            return approved.length > 0;
          }).pipe(storeUnavailable),
        deny: (handle) =>
          Effect.gen(function* () {
            const denied = yield* db
              .delete(consentRequests)
              .where(current(yield* hashOf(handle)))
              .returning({ handleHash: consentRequests.handleHash });

            return denied.length > 0;
          }).pipe(storeUnavailable),
      });
    }),
  );
}
