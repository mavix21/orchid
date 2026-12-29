import * as Option from "effect/Option";

import { connectTargetOf } from "../connect/connect-paths";
import type { FileRouteTypes } from "../routeTree.gen";

type FetchKind = "document" | "server-fn" | "server-route";

interface Invocation {
  readonly kind: FetchKind | "cron" | "queue";
  readonly target: string;
}

const routeKinds = {
  "/": "document",
  "/connect": "document",
  "/create-account": "document",
  "/r": "document",
  "/restore": "document",
  "/asset/$asset": "document",
  "/exchange": "document",
  "/links": "document",
  "/savings": "document",
  "/receive": "document",
  "/request": "document",
  "/pay/$id": "document",
  "/activity": "document",
  "/home": "document",
  "/settings": "document",
  "/send/$asset": "document",
  "/send": "document",
  "/api/agent": "server-route",
} satisfies Record<FileRouteTypes["to"], FetchKind>;

const pathSegments = (path: string) =>
  path.toLowerCase().split("/").filter(Boolean);

const routes = Object.entries(routeKinds).map(([pattern, kind]) => ({
  pattern,
  kind,
  segments: pathSegments(pattern),
}));

const unknownTarget = "unknown";

export const fetchInvocation = (
  url: URL,
  serverFnBase: string,
  serverFnIds: ReadonlySet<string>,
): Invocation => {
  if (url.pathname.startsWith(serverFnBase)) {
    const [serverFnId = ""] = url.pathname
      .slice(serverFnBase.length)
      .split("/", 1);

    return {
      kind: "server-fn",
      target: serverFnIds.has(serverFnId) ? serverFnId : unknownTarget,
    };
  }

  const connectTarget = connectTargetOf(url);

  if (Option.isSome(connectTarget))
    return { kind: "server-route", target: connectTarget.value };

  const requested = pathSegments(url.pathname);

  const route = routes.find(
    ({ segments }) =>
      segments.length === requested.length &&
      segments.every(
        (segment, index) =>
          segment.startsWith("$") || segment === requested[index],
      ),
  );

  return route
    ? { kind: route.kind, target: route.pattern }
    : { kind: "document", target: unknownTarget };
};

let isolate: string | undefined;

let invocationCount = 0;

const sequenceBucketOf = (sequence: number) =>
  sequence === 1 ? "1" : sequence <= 5 ? "2-5" : "6+";

const recordInvocation = (invocation: Invocation) => {
  isolate ??= crypto.randomUUID();
  invocationCount += 1;

  console.log({
    message: "Worker invocation",
    isolate,
    sequence: invocationCount,
    sequenceBucket: sequenceBucketOf(invocationCount),
    ...invocation,
  });
};

export const recordFetch = (
  request: Request,
  serverFnIds: ReadonlySet<string>,
) =>
  recordInvocation(
    fetchInvocation(
      new URL(request.url),
      import.meta.env.TSS_SERVER_FN_BASE,
      serverFnIds,
    ),
  );

export const recordCron = (controller: ScheduledController) =>
  recordInvocation({ kind: "cron", target: controller.cron });

export const recordQueue = (batch: MessageBatch) =>
  recordInvocation({ kind: "queue", target: batch.queue });
