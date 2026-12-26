import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type * as Redacted from "effect/Redacted";
import type { AccountAddress } from "../contract";

export const defaultRpcTimeout = Duration.seconds(10);

export const rpcReadConcurrency = 4;

export class WalletSettings extends Context.Service<
  WalletSettings,
  {
    readonly rpcUrl: string;
    readonly reserveSponsorAddress: AccountAddress;
    readonly reserveSponsorSecret: Redacted.Redacted<string>;
    readonly feePayerAddress: AccountAddress;
    readonly feePayerSecret: Redacted.Redacted<string>;
    readonly channelSecret: Redacted.Redacted<string>;
    readonly linkCleanupSecret: Redacted.Redacted<string>;
    readonly linkCleanupFallbackAddress: AccountAddress;
    readonly passkeyOrigins: ReadonlyArray<string>;
    readonly humanCheckSecret: Redacted.Redacted<string>;
    readonly sessionSecret: Redacted.Redacted<string>;
  }
>()("@workspace/wallet/server/WalletSettings") {}
