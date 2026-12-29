import { createServerFn } from "@tanstack/react-start";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  answerPrices,
  publicly,
  requestDatabaseLayer,
} from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";
import { readLumenHistory } from "./lumen-history.server";

const HistoryCall = Schema.Struct({});
const Closes = Schema.Array(Schema.Finite.check(Schema.isGreaterThan(0)));

const historyFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof HistoryCall.Encoded>())
  .handler(({ data }) =>
    answerPrices(HistoryCall, data, Closes, () =>
      publicly(readLumenHistory.pipe(Effect.provide(requestDatabaseLayer))),
    ),
  );

export const lumenHistory = reach(Closes, HistoryCall, {}, historyFn);
