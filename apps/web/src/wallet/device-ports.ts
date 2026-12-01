import { freshReads } from "@workspace/wallet";
import * as Effect from "effect/Effect";

import { paymentRequestPort } from "@/requests/payment-requests.functions";

import { port } from "./port.functions";

export const devicePorts = Effect.runSync(
  freshReads({ wallet: port, requests: paymentRequestPort }, "20 seconds"),
);
