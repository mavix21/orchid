import {
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";
import { Wallet } from "@workspace/wallet/server";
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

export default {
  fetch: (request: Request) => {
    recordFetch(request, builtServerFnIds);

    return paraglideMiddleware(request, () => startHandler(request));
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
