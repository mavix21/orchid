import { env } from "cloudflare:workers";
import {
  OAuthProvider,
  insufficientScope,
} from "@cloudflare/workers-oauth-provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { answeredWith } from "@/agent/http/status-answer";
import { answerGrantedMcp } from "@/agent/orchid-mcp.server";

import { walletReadScope } from "./consent-terms";
import { grantedCallOf, readsWallet } from "./granted-call";
import { oauthOptions } from "./oauth-api.server";
import type { Protocol } from "./protocol-dispatch";
import { guardedProtocol } from "./protocol-guard.server";

const providerFor = (origin: string) =>
  new OAuthProvider({
    ...oauthOptions(origin),
    apiHandler: {
      fetch: (request, _env, context) =>
        Option.match(grantedCallOf(context), {
          onNone: () => Promise.resolve(answeredWith(403)),
          onSome: (call) =>
            readsWallet(call)
              ? answerGrantedMcp(request, call.props.address)
              : Promise.resolve(
                  insufficientScope(
                    { ...call.auth, scope: [...call.auth.scope] },
                    [walletReadScope],
                  ),
                ),
        }),
    },
  });

const providers = new Map<string, OAuthProvider>();

const knownProvider = (origin: string) => {
  const provider = providers.get(origin) ?? providerFor(origin);

  providers.set(origin, provider);

  return provider;
};

export const answerProtocol: Protocol<
  Env,
  ExecutionContext
>["answerProtocol"] = (request, target, workerEnv, context) =>
  Effect.runPromise(
    guardedProtocol(request, target, env.PUBLIC_RATE_LIMITER).pipe(
      Effect.flatMap((admitted) =>
        Effect.promise(() =>
          knownProvider(new URL(request.url).origin).fetch(
            admitted,
            workerEnv,
            context,
          ),
        ),
      ),
      Effect.catch((status) => Effect.succeed(answeredWith(status))),
    ),
  );
