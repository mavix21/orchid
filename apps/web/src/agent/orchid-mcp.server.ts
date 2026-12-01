import { servedOrigins } from "../server/served-origins.server";
import { connectedAppWalletLayer } from "./connected-app-wallet.server";
import { servingMcp } from "./mcp.server";

export const answerGrantedMcp = servingMcp(
  connectedAppWalletLayer,
  servedOrigins,
);
