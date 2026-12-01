import {
  KeyStoreUnavailable,
  PendingEnrollmentRecord,
  type PendingEnrollmentStorage,
  type SealedKeyStore,
  browserAssertions,
  browserKeyStore,
  browserRegistration,
  browserRelyingParty,
  makeEnrollmentEffects,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { devicePorts } from "./device-ports";
import { pendingStorageKey } from "./enrollment";
import { markWalletOnDevice, rememberDeviceWallet } from "./wallet-cookie";

const pendingRecordJson = Schema.fromJsonString(PendingEnrollmentRecord);
const decodePending = Schema.decodeUnknownOption(pendingRecordJson);
const encodePending = Schema.encodeSync(pendingRecordJson);

const sessionPendingEnrollment: PendingEnrollmentStorage = {
  read: () =>
    Effect.sync(() => {
      try {
        const raw = sessionStorage.getItem(pendingStorageKey);

        if (raw === null) return Option.none();

        const decoded = decodePending(raw);

        if (Option.isNone(decoded))
          sessionStorage.removeItem(pendingStorageKey);

        return decoded;
      } catch {
        return Option.none();
      }
    }),
  write: (record) =>
    Effect.try({
      try: () => {
        sessionStorage.setItem(pendingStorageKey, encodePending(record));
      },
      catch: (cause) => new KeyStoreUnavailable({ cause }),
    }),
  clear: () =>
    Effect.sync(() => {
      try {
        sessionStorage.removeItem(pendingStorageKey);
      } catch {}
    }),
};

const webSealedKeyStore: SealedKeyStore = {
  readPublic: () =>
    browserKeyStore.readPublic().pipe(
      Effect.tap((stored) =>
        Effect.sync(() =>
          Option.match(stored, {
            onNone: () => markWalletOnDevice(false),
            onSome: rememberDeviceWallet,
          }),
        ),
      ),
    ),
  updatePublic: (update) =>
    browserKeyStore.updatePublic(update).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (Option.isSome(result)) rememberDeviceWallet(result.value.wallet);
        }),
      ),
    ),
  readSealed: () => browserKeyStore.readSealed(),
  readLinks: () => browserKeyStore.readLinks(),
  updateRecords: (update) => browserKeyStore.updateRecords(update),
  writeSealed: (wallet) =>
    browserKeyStore
      .writeSealed(wallet)
      .pipe(Effect.tap(() => Effect.sync(() => markWalletOnDevice(true)))),
  installSealed: (wallet) =>
    browserKeyStore
      .installSealed(wallet)
      .pipe(Effect.tap(() => Effect.sync(() => markWalletOnDevice(true)))),
};

const walletInstallLock = "orchid-wallet-install";

const acrossTabs = <A, E>(run: Effect.Effect<A, E>): Effect.Effect<A, E> =>
  "locks" in navigator
    ? Effect.tryPromise(() =>
        navigator.locks.request(walletInstallLock, () =>
          Effect.runPromiseExit(run),
        ),
      ).pipe(
        Effect.catch(() => Effect.exit(run)),
        Effect.flatMap((exit) => exit),
      )
    : run;

export const enrollmentEffects = makeEnrollmentEffects({
  port: devicePorts.wallet,
  store: webSealedKeyStore,
  registration: browserRegistration,
  assertions: browserAssertions,
  relyingParty: browserRelyingParty(),
  pending: sessionPendingEnrollment,
  exclusive: acrossTabs,
});
