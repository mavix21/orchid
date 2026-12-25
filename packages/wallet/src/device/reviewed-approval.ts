import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import type { Approval, SigningRequest } from "../contract";
import { network } from "../device-network";
import {
  AssertionIntent,
  AssertionRejected,
  OperationVerified,
  type PrfOutputMissing,
  type WrongCredential,
  verifyPinnedAssertion,
} from "./assertion";
import {
  CorruptDeviceWallet,
  type KeyStoreUnavailable,
  type PublicDeviceWallet,
  type SealedDeviceWallet,
  type SealedDevice,
  sameSeal,
} from "./key-store";
import {
  PhraseOpened,
  localPhrasePrfInput,
  openLocalEnvelope,
} from "./local-envelope";
import { DraftRejected, NoWallet } from "./outcomes";
import type { PasskeyCancelled, PasskeyFailed } from "./passkeys";
import type { SecretPhrase } from "./secret-phrase";
import { approveWithPhrase } from "./signing";

export class Reserved<R> extends Data.TaggedClass("Reserved")<{
  readonly reservation: R;
}> {}

export class Signature<S> extends Data.TaggedClass("Signature")<{
  readonly approval: S;
}> {}

class Signed<S, R> extends Data.TaggedClass("Signed")<{
  readonly approval: S;
  readonly reservation: R;
}> {}

export type WithPhrase = <B>(
  use: (phrase: SecretPhrase) => B,
) => Effect.Effect<B | CorruptDeviceWallet>;

export type ReviewedSigner<Q, S, W, E> = (
  request: Q,
  withPhrase: WithPhrase,
) => Effect.Effect<Signature<S> | W | CorruptDeviceWallet, E>;

export const signWithPhrase = (
  request: SigningRequest,
  withPhrase: WithPhrase,
) =>
  withPhrase(
    (phrase) => new Signature({ approval: approveWithPhrase(phrase, request) }),
  );

export const signWithKey =
  (sign: (request: SigningRequest) => Approval) => (request: SigningRequest) =>
    Effect.succeed(new Signature({ approval: sign(request) }));

export interface ReviewedOperation<Q, S, R, W, A, ReserveError, ReleaseError> {
  readonly record: SealedDeviceWallet;
  readonly request: Q;
  readonly operationInput?: Uint8Array<ArrayBuffer>;
  readonly sign: ReviewedSigner<Q, S, W, ReserveError>;
  readonly holds: (
    wallet: PublicDeviceWallet,
    request: Q,
  ) => Effect.Effect<boolean>;
  readonly reserve: (
    wallet: PublicDeviceWallet,
    operationOutput: Option.Option<Redacted.Redacted<Uint8Array<ArrayBuffer>>>,
  ) => Effect.Effect<Reserved<R> | W, ReserveError>;
  readonly unreserve: (reservation: R) => Effect.Effect<void, ReserveError>;
  readonly release: (
    approval: S,
    reservation: R,
  ) => Effect.Effect<A, ReleaseError>;
}

export type ApprovalWithheld =
  | NoWallet
  | DraftRejected
  | PasskeyCancelled
  | PasskeyFailed
  | WrongCredential
  | AssertionRejected
  | PrfOutputMissing
  | CorruptDeviceWallet;

export const approveReviewed = <Q, S, R, W, A, ReserveError, ReleaseError>(
  device: SealedDevice,
  operation: ReviewedOperation<Q, S, R, W, A, ReserveError, ReleaseError>,
): Effect.Effect<
  A | W | ApprovalWithheld,
  ReserveError | ReleaseError | KeyStoreUnavailable | CorruptDeviceWallet
> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* (): Effect.fn.Return<
      A | W | ApprovalWithheld,
      ReserveError | ReleaseError | KeyStoreUnavailable | CorruptDeviceWallet
    > {
      const { record, request } = operation;

      if (!(yield* operation.holds(record.public, request)))
        return new DraftRejected();

      const prfInput = yield* localPhrasePrfInput({
        network,
        address: record.public.address,
        salt: record.envelope.salt,
      });

      const verified = yield* restore(
        verifyPinnedAssertion(
          device.ceremony,
          device.relyingParty(),
          record.credential,
          AssertionIntent.Operation({
            prf: {
              first: prfInput,
              second: Option.fromNullishOr(operation.operationInput),
            },
          }),
        ),
      ).pipe(
        Effect.catchTags({
          PasskeyCancelled: (cancelled) => Effect.succeed(cancelled),
          PasskeyFailed: (failed) => Effect.succeed(failed),
        }),
      );

      if (Predicate.isTagged(verified, "EntryVerified"))
        return new AssertionRejected();

      if (!(verified instanceof OperationVerified)) return verified;

      const prf = verified.prf.first;
      const operationOutput = verified.prf.second;

      const sealedApproval: Effect.Effect<
        Signed<S, R> | W | ApprovalWithheld,
        ReserveError | KeyStoreUnavailable | CorruptDeviceWallet
      > = Effect.gen(function* () {
        const current = yield* restore(device.store.readSealed());

        if (Option.isNone(current)) return new NoWallet();

        const wallet = current.value.public;

        if (
          !sameSeal(current.value, record.public.address, record) ||
          !(yield* restore(operation.holds(wallet, request)))
        )
          return new DraftRejected();

        const reserved = yield* operation.reserve(wallet, operationOutput);

        if (!(reserved instanceof Reserved)) return reserved;

        return yield* Effect.gen(function* () {
          if (!(yield* operation.holds(wallet, request)))
            return new DraftRejected();

          const withPhrase: WithPhrase = (use) =>
            openLocalEnvelope(
              current.value.envelope,
              {
                network,
                address: wallet.address,
                credentialId: current.value.credential.id,
              },
              prf,
            ).pipe(
              Effect.map((opened) =>
                opened instanceof PhraseOpened
                  ? use(Redacted.value(opened.phrase))
                  : new CorruptDeviceWallet(),
              ),
            );

          const signature = yield* operation.sign(request, withPhrase);

          if (!(signature instanceof Signature)) return signature;

          return new Signed({
            approval: signature.approval,
            reservation: reserved.reservation,
          });
        }).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) && exit.value instanceof Signed
              ? Effect.void
              : Effect.ignore(operation.unreserve(reserved.reservation)),
          ),
        );
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            Redacted.value(prf).fill(0);

            if (Option.isSome(operationOutput))
              Redacted.value(operationOutput.value).fill(0);
          }),
        ),
      );

      const signed = yield* sealedApproval;

      if (!(signed instanceof Signed)) return signed;

      let releasing = false;

      return yield* restore(
        Effect.suspend(() => {
          releasing = true;

          return operation.release(signed.approval, signed.reservation);
        }),
      ).pipe(
        Effect.onExit(() =>
          releasing
            ? Effect.void
            : Effect.ignore(operation.unreserve(signed.reservation)),
        ),
      );
    }),
  );
