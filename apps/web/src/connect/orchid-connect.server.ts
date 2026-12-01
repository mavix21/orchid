import { servedOrigins } from "@/server/served-origins.server";

import { dispatchingConnect } from "./protocol-dispatch";

export const servingConnect = (
  serveApp: (request: Request) => Response | Promise<Response>,
) =>
  dispatchingConnect(
    serveApp,
    servedOrigins,
    () => import("./oauth-protocol.server"),
  );
