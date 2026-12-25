import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import {
  type AccountAddress,
  ChallengeIssued,
  type PasskeyChallenge,
  type ServiceFailed,
} from "@workspace/wallet";
import type { ConsentCheck } from "@workspace/wallet/server";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  ConsentApproved,
  ConsentDeclined,
  ConsentHandle,
  ConsentLapsed,
  ConsentShown,
  ConsentUnavailable,
} from "./consent-steps";
import { authorizePath } from "./connect-paths";
import type { ConsentRequests } from "./consent-requests.server";
import { walletReadScope } from "./consent-terms";
import { GrantedWallet } from "./granted-call";

export class ConsentRefusal extends Data.TaggedError("ConsentRefusal")<{}> {}

const clientNameLimit = 64;

export interface ConsentDesk {
  readonly oauth: Pick<
    OAuthHelpers,
    | "parseAuthRequest"
    | "describeConsent"
    | "beginConsent"
    | "approveConsent"
    | "denyConsent"
    | "completeAuthorization"
  >;
  readonly ask: <A>(call: () => Promise<A>) => Effect.Effect<A, ConsentRefusal>;
  readonly origin: string;
  readonly browser: Request;
  readonly requests: ConsentRequests["Service"];
  readonly ownerOf: (
    address: AccountAddress,
  ) => Effect.Effect<string, ServiceFailed>;
  readonly passOn: (headers: Headers) => Effect.Effect<void>;
}

const visibleText = (text: string) =>
  Array.from(
    text
      .replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu, "")
      .trim(),
  )
    .slice(0, clientNameLimit)
    .join("");

const shownClientName = ({
  clientName,
  clientId,
}: {
  readonly clientName: string;
  readonly clientId: string;
}) => visibleText(clientName) || visibleText(clientId);

export const openedConsent = (desk: ConsentDesk, search: string) =>
  Effect.gen(function* () {
    const asking = new Request(`${desk.origin}${authorizePath}${search}`);

    const request = yield* desk.ask(() => desk.oauth.parseAuthRequest(asking));

    if (request.codeChallenge === undefined) return new ConsentUnavailable();

    const client = yield* desk.ask(() => desk.oauth.describeConsent(request));

    const consent = yield* desk.ask(() => desk.oauth.beginConsent(request));

    const handle = yield* Schema.decodeEffect(ConsentHandle)(
      consent.handle,
    ).pipe(Effect.orDie);

    yield* desk.requests.open(handle);
    yield* desk.passOn(consent.headers);

    return new ConsentShown({
      handle,
      clientName: shownClientName(client),
      clientDomain: Option.fromNullishOr(client.clientDomain),
      redirectHost: client.redirectHost,
      redirectIsLoopback: client.redirectIsLoopback,
    });
  }).pipe(
    Effect.catchTag("ConsentRefusal", () =>
      Effect.succeed(new ConsentUnavailable()),
    ),
  );

export const challengedConsent = <E, R>(
  desk: ConsentDesk,
  handle: ConsentHandle,
  issue: Effect.Effect<PasskeyChallenge, E, R>,
) =>
  Effect.gen(function* () {
    const challenge = yield* issue;

    return (yield* desk.requests.challenge(handle, challenge))
      ? new ChallengeIssued({ challenge })
      : new ConsentLapsed();
  });

export const approvedConsent = <E, R>(
  desk: ConsentDesk,
  handle: ConsentHandle,
  verified: Effect.Effect<ConsentCheck, E, R>,
) =>
  Effect.gen(function* () {
    const check = yield* verified;

    if (!Predicate.isTagged(check, "ConsentVerified")) return check;

    if (!(yield* desk.requests.approve(handle, check.challenge)))
      return new ConsentLapsed();

    const consent = yield* desk.ask(() =>
      desk.oauth.approveConsent(desk.browser, handle, {
        scope: [walletReadScope],
      }),
    );

    const client = yield* desk.ask(() =>
      desk.oauth.describeConsent(consent.request),
    );

    const owner = yield* desk.ownerOf(check.address);

    const { redirectTo } = yield* desk.ask(() =>
      desk.oauth.completeAuthorization({
        request: consent.request,
        userId: owner,
        metadata: {
          clientName: shownClientName(client),
          clientDomain: client.clientDomain ?? null,
        },
        scope: consent.request.scope,
        props: GrantedWallet.make({ address: check.address }),
      }),
    );

    yield* desk.passOn(consent.headers);

    return new ConsentApproved({ redirectTo });
  }).pipe(
    Effect.catchTag("ConsentRefusal", () =>
      Effect.succeed(new ConsentLapsed()),
    ),
  );

export const deniedConsent = (desk: ConsentDesk, handle: ConsentHandle) =>
  Effect.gen(function* () {
    if (!(yield* desk.requests.deny(handle))) return new ConsentLapsed();

    const decline = yield* desk.ask(() =>
      desk.oauth.denyConsent(desk.browser, handle),
    );

    yield* desk.passOn(decline.headers);

    return new ConsentDeclined({ redirectTo: decline.redirectTo });
  }).pipe(
    Effect.catchTag("ConsentRefusal", () =>
      Effect.succeed(new ConsentLapsed()),
    ),
  );
