import { createServerFn } from "@tanstack/react-start";
import { YieldAvailability } from "@workspace/wallet";
import { YieldRoute } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { answerYieldRoute, speakingForSession } from "../server/wallet.server";
import { accepted, reach } from "@/wallet/reach";
import { sessionLapse } from "@/wallet/session-lapse";

const AvailabilityCall = Schema.Struct({});

const availabilityFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AvailabilityCall.Encoded>())
  .handler(({ data }) =>
    answerYieldRoute(AvailabilityCall, data, YieldAvailability, () =>
      speakingForSession(YieldRoute.use((route) => route.availability)),
    ),
  );

export const investingAvailability = reach(
  YieldAvailability,
  AvailabilityCall,
  {},
  availabilityFn,
).pipe(
  Effect.catch((failure) => Effect.succeed(failure)),
  Effect.tap((outcome) =>
    Effect.sync(() => {
      if (Predicate.isTagged(outcome, "SessionRequired")) sessionLapse.note();
    }),
  ),
);
