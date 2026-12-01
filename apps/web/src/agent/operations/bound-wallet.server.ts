import type { AgentWallet } from "@workspace/wallet/server";
import * as Context from "effect/Context";

export class BoundWallet extends Context.Service<BoundWallet, AgentWallet>()(
  "@web/agent/BoundWallet",
) {}
