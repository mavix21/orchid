import { createHmac } from "node:crypto";

export const recordVisit = (
  request: Request,
  response: Response,
  env: Pick<Env, "VISITS" | "SESSION_SECRET">,
  now = new Date(),
) => {
  const { headers } = request;
  const ip = headers.get("cf-connecting-ip");

  if (
    request.method !== "GET" ||
    headers.get("sec-fetch-dest") !== "document" ||
    headers.get("sec-purpose")?.includes("prefetch") ||
    headers.get("purpose") === "prefetch" ||
    !ip ||
    !response.ok ||
    !response.headers.get("content-type")?.startsWith("text/html") ||
    new URL(request.url).hostname !== "orchid-testnet.mavix.workers.dev"
  )
    return;

  const day = now.toISOString().slice(0, 10);

  try {
    const visitor = createHmac("sha256", env.SESSION_SECRET)
      .update(
        JSON.stringify(["orchid:visit:v1", day, ip, headers.get("user-agent")]),
      )
      .digest("hex");

    env.VISITS.writeDataPoint({ indexes: [visitor], blobs: [day] });
  } catch {
    console.warn("Could not record visit");
  }
};
