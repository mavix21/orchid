import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { AccountAddress, ConsentCheck } from "@workspace/wallet";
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
import { authorizePath, walletReadScope } from "./consent-terms";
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
  readonly ownerOf: (address: AccountAddress) => Effect.Effect<string>;
  readonly passOn: (headers: Headers) => Effect.Effect<void>;
}

export const shownClientName = (name: string) =>
  Array.from(name.replace(/[\p{Cc}\p{Cf}]/gu, "").trim())
    .slice(0, clientNameLimit)
    .join("");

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

    yield* desk.passOn(consent.headers);

    return new ConsentShown({
      handle,
      clientName: shownClientName(client.clientName),
      clientDomain: Option.fromNullishOr(client.clientDomain),
      redirectHost: client.redirectHost,
      redirectIsLoopback: client.redirectIsLoopback,
    });
  }).pipe(
    Effect.catchTag("ConsentRefusal", () =>
      Effect.succeed(new ConsentUnavailable()),
    ),
  );

export const approvedConsent = <E, R>(
  desk: ConsentDesk,
  handle: ConsentHandle,
  verified: Effect.Effect<ConsentCheck, E, R>,
) =>
  Effect.gen(function* () {
    const check = yield* verified;

    if (!Predicate.isTagged(check, "ConsentVerified")) return check;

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
          clientName: shownClientName(client.clientName),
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
  desk
    .ask(() => desk.oauth.denyConsent(desk.browser, handle))
    .pipe(
      Effect.tap((decline) => desk.passOn(decline.headers)),
      Effect.map(
        (decline) => new ConsentDeclined({ redirectTo: decline.redirectTo }),
      ),
      Effect.catchTag("ConsentRefusal", () =>
        Effect.succeed(new ConsentLapsed()),
      ),
    );
