import {
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";
import { Wallet } from "@workspace/wallet/server";
import { dispatchingConnect } from "./connect/protocol-dispatch";
import { builtServerFnIds } from "virtual:orchid/built-server-fn-ids";
import { registerSenderLanguageOnServer } from "./locale/sender-language";
import { paraglideMiddleware } from "./paraglide/server";
import {
  recordCron,
  recordFetch,
  recordQueue,
} from "./server/invocation-log.server";
import { servedOrigins } from "./server/served-origins.server";
import { recordVisit } from "./server/visitors.server";
import { runWallet } from "./server/wallet.server";
import { attendMessage } from "./server/work.server";

const startHandler = createStartHandler(defaultStreamHandler);

registerSenderLanguageOnServer();

const serve = dispatchingConnect(
  (request) => paraglideMiddleware(request, () => startHandler(request)),
  servedOrigins,
  () => import("./connect/oauth-protocol.server"),
);

export default {
  fetch: async (request: Request, env: Env, context: ExecutionContext) => {
    recordFetch(request, builtServerFnIds);

    const response = await serve(request, env, context);

    recordVisit(request, response, env);

    return response;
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
