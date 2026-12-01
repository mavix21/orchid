import { createIsomorphicFn } from "@tanstack/react-start";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { viewerTimeZone } from "@/locale/format";

export const rendersForSession = createIsomorphicFn()
  .server(async () => {
    if (Option.isNone(viewerTimeZone())) return false;

    const { renderedSession } = await import("./session-prefetch");

    return Effect.runPromise(
      renderedSession.pipe(
        Effect.map(Option.isSome),
        Effect.orElseSucceed(() => false),
      ),
    );
  })
  .client(() => false);
