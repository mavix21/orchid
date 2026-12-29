import { createServerFn } from "@tanstack/react-start";
import * as Schema from "effect/Schema";

import { answerLumenHistory, publicly } from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";
import { readLumenHistory } from "./lumen-history.server";

const HistoryCall = Schema.Struct({});
const Closes = Schema.Array(Schema.Finite.check(Schema.isGreaterThan(0)));

const historyFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof HistoryCall.Encoded>())
  .handler(({ data }) =>
    answerLumenHistory(HistoryCall, data, Closes, () =>
      publicly(readLumenHistory),
    ),
  );

export const lumenHistory = reach(Closes, HistoryCall, {}, historyFn);
