import { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { WalletPort } from "../src/contract";
import type { RelyingParty } from "../src/device/assertion";
import { browserKeyStore } from "../src/device/browser-key-store";
import { relyingParty } from "./sealed-wallet-fixtures";
import { assertTagged } from "./tagged";
import {
  type EnrollmentDependencies,
  type PendingEnrollmentRecord,
  type PendingEnrollmentStorage,
  PendingActivation,
  PendingCandidate,
} from "../src/device/enrollment";
import { LocalPhraseEnvelope } from "../src/device/local-envelope";
import { backupSalt, openPhrase } from "../src/device/phrase-seal";
import { backups, usernames, wallets } from "../src/server/tables.server";
import { SoftwareAuthenticator } from "./software-authenticator";

export const withTamperedEnvelope = (record: PendingEnrollmentRecord) => {
  const ciphertext = Uint8Array.from(record.candidate.envelope.ciphertext);

  ciphertext[0] = (ciphertext[0] ?? 0) ^ 0xff;

  return new PendingActivation({
    enrollment: record.enrollment,
    review: record.review,
    candidate: new PendingCandidate({
      ...record.candidate,
      envelope: new LocalPhraseEnvelope({
        ...record.candidate.envelope,
        ciphertext,
      }),
    }),
  });
};

export const withoutReview = (record: PendingEnrollmentRecord) =>
  record instanceof PendingActivation
    ? new PendingActivation({ ...record, review: undefined })
    : record;

export const enrollmentPartsFor = (
  port: WalletPort,
  auth: SoftwareAuthenticator,
  pending?: PendingEnrollmentStorage,
  party: RelyingParty = relyingParty,
  exclusive?: EnrollmentDependencies["exclusive"],
): EnrollmentDependencies => ({
  port,
  store: browserKeyStore,
  registration: auth.registration,
  assertions: auth.assertions,
  relyingParty: party,
  pending,
  exclusive,
});

export const tableRows = Effect.gen(function* () {
  const db = yield* Database;

  return {
    backups: yield* db.select().from(backups),
    usernames: yield* db.select().from(usernames),
    wallets: yield* db.select().from(wallets),
  };
});

export const restoreBackupPhrase = (
  port: WalletPort,
  auth: SoftwareAuthenticator,
) =>
  Effect.gen(function* () {
    const challenge = yield* port.restoreChallenge();

    const authenticated = Option.getOrThrow(
      yield* auth.passkeys.authenticate(challenge, yield* backupSalt),
    );

    const restored = yield* port.restore(authenticated.assertion);

    assertTagged(restored, "BackupFound");

    return {
      profile: restored.profile,
      phrase: Option.getOrThrow(
        yield* openPhrase(authenticated.prf, restored.sealed),
      ),
    };
  });
