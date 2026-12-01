import {
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";
import { Wallet } from "@workspace/wallet/server";
import { authorizePath, consentPath } from "./connect/consent-terms";
import { authorizing } from "./connect/oauth.server";
import { builtServerFnIds } from "virtual:orchid/built-server-fn-ids";
import { registerSenderLanguageOnServer } from "./locale/sender-language";
import { paraglideMiddleware } from "./paraglide/server";
import {
  recordCron,
  recordFetch,
  recordQueue,
} from "./server/invocation-log.server";
import { runWallet } from "./server/wallet.server";
import { attendMessage } from "./server/work.server";

const startHandler = createStartHandler(defaultStreamHandler);

registerSenderLanguageOnServer();

const unframed = async (answer: Promise<Response>, consent: boolean) => {
  const page = await answer;

  if (!(page.headers.get("content-type") ?? "").startsWith("text/html"))
    return page;

  const headers = new Headers(page.headers);

  headers.set("content-security-policy", "frame-ancestors 'none'");
  headers.set("x-frame-options", "DENY");

  if (consent) headers.set("referrer-policy", "no-referrer");

  return new Response(page.body, {
    status: page.status,
    statusText: page.statusText,
    headers,
  });
};

const routePath = (url: URL) => url.pathname.toLowerCase().replace(/\/+$/u, "");

const consentPage = (url: URL) =>
  Response.redirect(`${url.origin}${consentPath}#${url.search.slice(1)}`, 303);

const serveApp = (request: Request) => {
  const url = new URL(request.url);

  if (routePath(url) === authorizePath) return consentPage(url);

  return unframed(
    paraglideMiddleware(request, () => startHandler(request)),
    routePath(url) === consentPath,
  );
};

const serveAuthorized = authorizing(serveApp);

export default {
  fetch: (request: Request, env: Env, context: ExecutionContext) => {
    recordFetch(request, builtServerFnIds);

    return serveAuthorized(request, env, context);
  },
  scheduled: async (controller: ScheduledController) => {
    recordCron(controller);
    await runWallet(Wallet.use((wallet) => wallet.scheduled));
  },
  queue: async (batch: MessageBatch) => {
    recordQueue(batch);

    for (const message of batch.messages) await attendMessage(message);
  },
};
