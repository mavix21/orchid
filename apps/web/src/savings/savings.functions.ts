import { createServerFn } from "@tanstack/react-start";
import {
  AccountAddress,
  ActivateSavingsStep,
  AuthorizationNonceStep,
  EvmAddress,
  SavingsActivation,
  SavingsActivationStep,
  type SavingsPort,
  YieldAvailability,
} from "@workspace/wallet";
import { YieldAccounts, YieldRoute } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  answerYieldAccounts,
  answerYieldRoute,
  speakingFor,
  speakingForSession,
} from "../server/wallet.server";
import { accepted, reach } from "@/wallet/reach";
import { sessionLapse } from "@/wallet/session-lapse";

const AvailabilityCall = Schema.Struct({});

const AccountCall = Schema.Struct({
  address: AccountAddress,
  account: EvmAddress,
});

const ActivateCall = Schema.Struct({ activation: SavingsActivation });

const availabilityFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AvailabilityCall.Encoded>())
  .handler(({ data }) =>
    answerYieldRoute(AvailabilityCall, data, YieldAvailability, () =>
      speakingForSession(YieldRoute.use((route) => route.availability)),
    ),
  );

const authorizationNonceFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AccountCall.Encoded>())
  .handler(({ data }) =>
    answerYieldAccounts(AccountCall, data, AuthorizationNonceStep, (decoded) =>
      speakingFor(
        decoded.address,
        YieldAccounts.use((accounts) =>
          accounts.authorizationNonce(decoded.address, decoded.account),
        ),
      ),
    ),
  );

const activateFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ActivateCall.Encoded>())
  .handler(({ data }) =>
    answerYieldAccounts(ActivateCall, data, ActivateSavingsStep, (decoded) =>
      speakingFor(
        decoded.activation.stellarExit,
        YieldAccounts.use((accounts) => accounts.activate(decoded.activation)),
      ),
    ),
  );

const activationFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AccountCall.Encoded>())
  .handler(({ data }) =>
    answerYieldAccounts(AccountCall, data, SavingsActivationStep, (decoded) =>
      speakingFor(
        decoded.address,
        YieldAccounts.use((accounts) =>
          accounts.activation(decoded.address, decoded.account),
        ),
      ),
    ),
  );

const noteLapse = <A, E>(outcome: Effect.Effect<A, E>) =>
  outcome.pipe(
    Effect.tapError((failure) =>
      Effect.sync(() => {
        if (Predicate.isTagged(failure, "SessionRequired")) sessionLapse.note();
      }),
    ),
  );

export const savingsPort: SavingsPort = {
  authorizationNonce: (address, account) =>
    noteLapse(
      reach(
        AuthorizationNonceStep,
        AccountCall,
        { address, account },
        authorizationNonceFn,
      ),
    ),
  activate: (activation) =>
    noteLapse(
      reach(ActivateSavingsStep, ActivateCall, { activation }, activateFn),
    ),
  activation: (address, account) =>
    noteLapse(
      reach(
        SavingsActivationStep,
        AccountCall,
        { address, account },
        activationFn,
      ),
    ),
};

export const savingsAvailability = reach(
  YieldAvailability,
  AvailabilityCall,
  {},
  availabilityFn,
).pipe(
  Effect.catch((failure) => Effect.succeed(failure)),
  Effect.tap((outcome) =>
    Effect.sync(() => {
      if (Predicate.isTagged(outcome, "SessionRequired")) sessionLapse.note();
    }),
  ),
);
