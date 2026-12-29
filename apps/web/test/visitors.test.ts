import { expect, it } from "vitest";
import { recordVisit } from "../src/server/visitors.server";

const page = new Response("", { headers: { "content-type": "text/html" } });

const navigation = (ip: string, path = "/") =>
  new Request(`https://orchid-testnet.mavix.workers.dev${path}`, {
    headers: {
      "cf-connecting-ip": ip,
      "sec-fetch-dest": "document",
      "user-agent": "Example browser",
    },
  });

const captureVisits = () => {
  const points: AnalyticsEngineDataPoint[] = [];

  const env = {
    SESSION_SECRET: "test",
    VISITS: {
      writeDataPoint(point = {}) {
        points.push(point);
      },
    },
  };

  return { points, env };
};

it("groups visits across pages for one UTC day without exporting request data", () => {
  const { points, env } = captureVisits();

  const today = new Date("2026-12-29T23:59:59Z");
  const tomorrow = new Date("2026-12-30T00:00:00Z");
  const first = navigation("192.0.2.1", "/pay/private?value=secret");

  recordVisit(first, page, env, today);
  recordVisit(navigation("192.0.2.1"), page, env, today);
  recordVisit(navigation("192.0.2.2"), page, env, today);
  recordVisit(first, page, env, tomorrow);

  expect(points[0]).toEqual({
    indexes: [expect.stringMatching(/^[a-f0-9]{64}$/)],
    blobs: ["2026-12-29"],
  });
  expect(points[1]).toEqual(points[0]);
  expect(points[2].indexes).not.toEqual(points[0].indexes);
  expect(points[3].indexes).not.toEqual(points[0].indexes);
});

const prefetch = navigation("192.0.2.1");

prefetch.headers.set("sec-purpose", "prefetch");

it.each([
  ["a speculative load", prefetch, page],
  ["a data response", navigation("192.0.2.1"), Response.json({})],
  [
    "an HTML error page",
    navigation("192.0.2.1"),
    new Response("", { status: 404, headers: page.headers }),
  ],
])("excludes %s", (_, request, response) => {
  const { points, env } = captureVisits();

  recordVisit(request, response, env);

  expect(points).toEqual([]);
});
