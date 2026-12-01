import {
  AuthorizationError,
  CimdFetchError,
} from "@cloudflare/workers-oauth-provider";
import { createServerFn } from "@tanstack/react-start";
import {
  appendResponseHeader,
  getRequest,
  getRequestUrl,
} from "@tanstack/react-start/server";
import { PasskeyAssertion } from "@workspace/wallet";
import { PasskeyConsent } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { publicly } from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

import { answerConnect } from "./answer-connect.server";
import { ConnectedAppOwners } from "./connected-app-owners.server";
import {
  ConsentRefusal,
  approvedConsent,
  challengedConsent,
  deniedConsent,
  openedConsent,
} from "./consent-flow";
import { ConsentRequests } from "./consent-requests.server";
import {
  ChallengeConsentStep,
  ConsentHandle,
  ConsentSearch,
  ConsentStep,
  DenyConsentStep,
  OpenConsentStep,
} from "./consent-steps";
import { requestedOAuth } from "./oauth-api.server";

const OpenCall = Schema.Struct({ search: ConsentSearch });

const ChallengeCall = Schema.Struct({ handle: ConsentHandle });

const ApproveCall = Schema.Struct({
  handle: ConsentHandle,
  assertion: PasskeyAssertion,
});

const DenyCall = Schema.Struct({ handle: ConsentHandle });

const asked = <A>(call: () => Promise<A>) =>
  Effect.promise(() =>
    call().then(Result.succeed, (cause) =>
      cause instanceof AuthorizationError || cause instanceof CimdFetchError
        ? Result.fail(new ConsentRefusal())
        : Promise.reject(cause),
    ),
  ).pipe(Effect.flatMap(Effect.fromResult));

const passedOn = (headers: Headers) =>
  Effect.sync(() => {
    for (const cookie of headers.getSetCookie())
      appendResponseHeader("set-cookie", cookie);
  });

const desk = Effect.gen(function* () {
  const oauth = yield* requestedOAuth;
  const owners = yield* ConnectedAppOwners;
  const requests = yield* ConsentRequests;

  return {
    oauth,
    ask: asked,
    origin: getRequestUrl().origin,
    browser: getRequest(),
    requests,
    ownerOf: owners.assign,
    passOn: passedOn,
  };
});

const opened = (search: string) =>
  desk.pipe(Effect.flatMap((at) => openedConsent(at, search)));

const challenged = (handle: ConsentHandle) =>
  desk.pipe(
    Effect.flatMap((at) =>
      challengedConsent(
        at,
        handle,
        PasskeyConsent.use((consent) => consent.challenge),
      ),
    ),
  );

const approved = (handle: ConsentHandle, assertion: PasskeyAssertion) =>
  desk.pipe(
    Effect.flatMap((at) =>
      approvedConsent(
        at,
        handle,
        PasskeyConsent.use((consent) => consent.verify(assertion)),
      ),
    ),
  );

const denied = (handle: ConsentHandle) =>
  desk.pipe(Effect.flatMap((at) => deniedConsent(at, handle)));

const openConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof OpenCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(OpenCall, data, OpenConsentStep, (decoded) =>
      publicly(opened(decoded.search)),
    ),
  );

const consentChallengeFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ChallengeCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(ChallengeCall, data, ChallengeConsentStep, (decoded) =>
      publicly(challenged(decoded.handle)),
    ),
  );

const approveConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ApproveCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(ApproveCall, data, ConsentStep, (decoded) =>
      publicly(approved(decoded.handle, decoded.assertion)),
    ),
  );

const denyConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof DenyCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(DenyCall, data, DenyConsentStep, (decoded) =>
      publicly(denied(decoded.handle)),
    ),
  );

export const consentChallenge = (handle: ConsentHandle) =>
  reach(ChallengeConsentStep, ChallengeCall, { handle }, consentChallengeFn);

export const approveConsent = (
  handle: ConsentHandle,
  assertion: PasskeyAssertion,
) => reach(ConsentStep, ApproveCall, { handle, assertion }, approveConsentFn);

export const openConsent = (search: string) =>
  reach(OpenConsentStep, OpenCall, { search }, openConsentFn);

export const denyConsent = (handle: ConsentHandle) =>
  reach(DenyConsentStep, DenyCall, { handle }, denyConsentFn);
