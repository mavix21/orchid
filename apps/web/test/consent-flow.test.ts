import type {
  AuthRequest,
  CompleteAuthorizationOptions,
} from "@cloudflare/workers-oauth-provider";
import { AssertionRefused, PasskeyChallenge } from "@workspace/wallet";
import { ConsentVerified } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vitest";

import {
  type ConsentDesk,
  ConsentRefusal,
  approvedConsent,
  challengedConsent,
  openedConsent,
} from "../src/connect/consent-flow";
import { ConnectedAppOwners } from "../src/connect/connected-app-owners.server";
import { ConsentRequests } from "../src/connect/consent-requests.server";
import {
  ConsentApproved,
  ConsentHandle,
  ConsentLapsed,
  ConsentShown,
  ConsentUnavailable,
} from "../src/connect/consent-steps";
import { grantedCallOf, readsWallet } from "../src/connect/granted-call";
import { holderAddress } from "./agent-fixtures";
import { dbLayer } from "./test-database";

const origin = "https://orchid.example";

const handle = Schema.decodeSync(ConsentHandle)("handle-1");

const asked: AuthRequest = {
  responseType: "code",
  clientId: "https://client.example/metadata.json",
  redirectUri: "http://localhost:53124/callback",
  scope: ["wallet:read"],
  state: "12345678901234567890",
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
};

const openRequests: ConsentRequests["Service"] = {
  open: () => Effect.void,
  challenge: () => Effect.succeed(true),
  approve: () => Effect.succeed(true),
  deny: () => Effect.succeed(true),
};

const passkeyChallenge = () =>
  Schema.decodeSync(PasskeyChallenge)(
    Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(
      crypto.getRandomValues(new Uint8Array(32)),
    ),
  );

const verified = (challenge: PasskeyChallenge) =>
  Effect.succeed(new ConsentVerified({ address: holderAddress, challenge }));

const deskWith = (
  request: AuthRequest,
  requests: ConsentRequests["Service"] = openRequests,
) => {
  const completeAuthorization = vi.fn(
    async (_options: CompleteAuthorizationOptions) => ({
      redirectTo: "http://localhost:53124/callback?code=abc",
    }),
  );

  const oauth: ConsentDesk["oauth"] = {
    parseAuthRequest: async () => request,
    describeConsent: async () => ({
      clientId: request.clientId,
      clientName: "‮Claude\u0007 ".concat("x".repeat(100)),
      clientDomain: "client.example",
      redirectUri: request.redirectUri,
      redirectHost: "localhost",
      redirectIsLoopback: true,
      scope: request.scope,
    }),
    beginConsent: vi.fn(async () => ({ handle, headers: new Headers() })),
    approveConsent: vi.fn(async () => ({ request, headers: new Headers() })),
    denyConsent: async () => ({
      request,
      redirectTo: "http://localhost:53124/callback?error=access_denied",
      headers: new Headers(),
    }),
    completeAuthorization,
  };

  const desk: ConsentDesk = {
    oauth,
    ask: (call) =>
      Effect.tryPromise({ try: call, catch: () => new ConsentRefusal() }),
    origin,
    browser: new Request(`${origin}/_serverFn`),
    requests,
    ownerOf: () => Effect.succeed("opaque-owner"),
    passOn: () => Effect.void,
  };

  return { desk, oauth, completeAuthorization };
};

it("shows the client's domain and a cleaned, bounded name", async () => {
  const { desk } = deskWith(asked);

  const shown = await Effect.runPromise(openedConsent(desk, "?x=1"));

  expect(shown).toEqual(
    new ConsentShown({
      handle,
      clientName: `Claude ${"x".repeat(57)}`,
      clientDomain: Option.some("client.example"),
      redirectHost: "localhost",
      redirectIsLoopback: true,
    }),
  );
});

it("refuses a request without PKCE before starting a consent", async () => {
  const { desk, oauth } = deskWith({ ...asked, codeChallenge: undefined });

  const shown = await Effect.runPromise(openedConsent(desk, "?x=1"));

  expect({
    shown,
    started: vi.mocked(oauth.beginConsent).mock.calls.length,
  }).toEqual({ shown: new ConsentUnavailable(), started: 0 });
});

it("shows a refused request on the page instead of redirecting", async () => {
  const { desk } = deskWith(asked);

  const refusing: ConsentDesk = {
    ...desk,
    ask: () => Effect.fail(new ConsentRefusal()),
  };

  expect(await Effect.runPromise(openedConsent(refusing, "?x=1"))).toEqual(
    new ConsentUnavailable(),
  );
});

it("grants nothing when the passkey is refused", async () => {
  const { desk, oauth, completeAuthorization } = deskWith(asked);

  const step = await Effect.runPromise(
    approvedConsent(desk, handle, Effect.succeed(new AssertionRefused())),
  );

  expect({
    step,
    approved: vi.mocked(oauth.approveConsent).mock.calls.length,
    granted: completeAuthorization.mock.calls.length,
  }).toEqual({ step: new AssertionRefused(), approved: 0, granted: 0 });
});

it("grants read access to the verified wallet under an opaque owner", async () => {
  const { desk, completeAuthorization } = deskWith(asked);

  const step = await Effect.runPromise(
    approvedConsent(desk, handle, verified(passkeyChallenge())),
  );

  expect(step).toEqual(
    new ConsentApproved({
      redirectTo: "http://localhost:53124/callback?code=abc",
    }),
  );
  expect(completeAuthorization.mock.calls[0]?.[0]).toMatchObject({
    userId: "opaque-owner",
    scope: ["wallet:read"],
    props: { address: holderAddress },
  });
});

const storedIn = <A, E>(
  program: Effect.Effect<A, E, ConsentRequests | ConnectedAppOwners>,
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.mergeAll(ConsentRequests.layer, ConnectedAppOwners.layer).pipe(
          Layer.provide(dbLayer),
        ),
      ),
    ),
  );

const shownHandle = () => Schema.decodeSync(ConsentHandle)(crypto.randomUUID());

it("authorizes a request once when two verified approvals race", async () => {
  const shown = shownHandle();
  const challenge = passkeyChallenge();

  const steps = await storedIn(
    Effect.gen(function* () {
      const requests = yield* ConsentRequests;
      const { desk } = deskWith(asked, requests);

      yield* requests.open(shown);
      yield* challengedConsent(desk, shown, Effect.succeed(challenge));

      const approving = approvedConsent(desk, shown, verified(challenge));

      return yield* Effect.all([approving, approving], {
        concurrency: "unbounded",
      });
    }),
  );

  expect(steps.map(({ _tag }) => _tag).sort()).toEqual([
    "ConsentApproved",
    "ConsentLapsed",
  ]);
});

it("refuses a passkey confirmed for another request", async () => {
  const shown = shownHandle();
  const other = shownHandle();
  const challenge = passkeyChallenge();

  const step = await storedIn(
    Effect.gen(function* () {
      const requests = yield* ConsentRequests;
      const { desk } = deskWith(asked, requests);

      yield* Effect.forEach([shown, other], requests.open);
      yield* challengedConsent(desk, other, Effect.succeed(challenge));
      yield* challengedConsent(desk, shown, Effect.succeed(passkeyChallenge()));

      return yield* approvedConsent(desk, shown, verified(challenge));
    }),
  );

  expect(step).toEqual(new ConsentLapsed());
});

it("files every grant of a wallet under one owner, whichever is authorized first", async () => {
  const { assigned, found } = await storedIn(
    Effect.gen(function* () {
      const owners = yield* ConnectedAppOwners;

      const assigned = yield* Effect.all(
        [owners.assign(holderAddress), owners.assign(holderAddress)],
        { concurrency: "unbounded" },
      );

      return { assigned, found: yield* owners.find(holderAddress) };
    }),
  );

  expect(assigned.map(Option.some)).toEqual([found, found]);
});

it.each<{ name: string; context: object; reads: Option.Option<boolean> }>([
  {
    name: "serves a token that carries wallet:read",
    context: {
      props: { address: holderAddress },
      auth: { token: "t", audience: "a", scope: ["wallet:read"] },
    },
    reads: Option.some(true),
  },
  {
    name: "refuses a token without wallet:read",
    context: {
      props: { address: holderAddress },
      auth: { token: "t", audience: "a", scope: ["other"] },
    },
    reads: Option.some(false),
  },
  {
    name: "refuses a call whose wallet cannot be read from the token",
    context: {
      props: { address: "not an address" },
      auth: { token: "t", audience: "a", scope: ["wallet:read"] },
    },
    reads: Option.none(),
  },
])("$name", ({ context, reads }) => {
  expect(Option.map(grantedCallOf(context), readsWallet)).toEqual(reads);
});
