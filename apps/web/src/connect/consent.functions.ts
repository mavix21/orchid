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
import { PasskeyAssertion, PasskeyChallenge } from "@workspace/wallet";
import { Wallet } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { answerWallet, publicly } from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

import {
  ConsentRefusal,
  approvedConsent,
  deniedConsent,
  openedConsent,
} from "./consent-flow";
import {
  ConsentHandle,
  ConsentSearch,
  ConsentStep,
  DenyConsentStep,
  OpenConsentStep,
} from "./consent-steps";
import { grantOwnerOf } from "./grant-owner.server";
import { requestedOAuth } from "./oauth.server";

const OpenCall = Schema.Struct({ search: ConsentSearch });

const ChallengeCall = Schema.Struct({});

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

  return {
    oauth,
    ask: asked,
    origin: getRequestUrl().origin,
    browser: getRequest(),
    ownerOf: grantOwnerOf,
    passOn: passedOn,
  };
});

const opened = (search: string) =>
  desk.pipe(Effect.flatMap((at) => openedConsent(at, search)));

const approved = (handle: ConsentHandle, assertion: PasskeyAssertion) =>
  desk.pipe(
    Effect.flatMap((at) =>
      approvedConsent(
        at,
        handle,
        Wallet.use((wallet) => wallet.verifyConsent(assertion)),
      ),
    ),
  );

const denied = (handle: ConsentHandle) =>
  desk.pipe(Effect.flatMap((at) => deniedConsent(at, handle)));

const openConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof OpenCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(OpenCall, data, OpenConsentStep, (decoded) =>
      publicly(opened(decoded.search)),
    ),
  );

const consentChallengeFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ChallengeCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ChallengeCall, data, PasskeyChallenge, () =>
      publicly(Wallet.use((wallet) => wallet.consentChallenge())),
    ),
  );

const approveConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ApproveCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ApproveCall, data, ConsentStep, (decoded) =>
      publicly(approved(decoded.handle, decoded.assertion)),
    ),
  );

const denyConsentFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof DenyCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(DenyCall, data, DenyConsentStep, (decoded) =>
      publicly(denied(decoded.handle)),
    ),
  );

export const consentChallenge = () =>
  reach(PasskeyChallenge, ChallengeCall, {}, consentChallengeFn);

export const approveConsent = (
  handle: ConsentHandle,
  assertion: PasskeyAssertion,
) => reach(ConsentStep, ApproveCall, { handle, assertion }, approveConsentFn);

export const openConsent = (search: string) =>
  reach(OpenConsentStep, OpenCall, { search }, openConsentFn);

export const denyConsent = (handle: ConsentHandle) =>
  reach(DenyConsentStep, DenyCall, { handle }, denyConsentFn);
