import { spawn } from "node:child_process";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  http,
  type Address,
  createPublicClient,
  createWalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  type NetworkProfile,
  networkProfiles,
} from "../src/contract/network-profile";
import {
  deterministicDeployer,
  yieldAccountDeployment,
} from "../scripts/yield-account-deployment";

export const deployerSecret =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export const relayerSecret =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const listening = /Listening on (\S+)/u;

export class BaseLedger extends Context.Service<
  BaseLedger,
  {
    readonly profile: NetworkProfile;
    readonly deployedAt: Address;
    readonly client: ReturnType<typeof createPublicClient>;
  }
>()("test/BaseLedger") {}

const startAnvil = Effect.acquireRelease(
  Effect.callback<{ readonly url: string; readonly stop: () => void }>(
    (resume) => {
      const anvil = spawn("anvil", [
        "--chain-id",
        String(networkProfiles.testnet.yieldRoute.base.chainId),
        "--port",
        "0",
      ]);

      anvil.stdout.on("data", (chunk: Buffer) => {
        const found = listening.exec(chunk.toString());

        if (found?.[1] !== undefined)
          resume(
            Effect.succeed({
              url: `http://${found[1]}`,
              stop: () => anvil.kill(),
            }),
          );
      });

      anvil.on("error", (cause) => resume(Effect.die(cause)));
      anvil.on("exit", (code) =>
        resume(
          Effect.die(new Error(`anvil exited with ${code} before listening`)),
        ),
      );
    },
  ),
  (anvil) => Effect.sync(anvil.stop),
);

export const baseLedgerLayer = Layer.effect(
  BaseLedger,
  Effect.gen(function* () {
    const { url } = yield* startAnvil;
    const testnet = networkProfiles.testnet;

    const profile: NetworkProfile = {
      ...testnet,
      yieldRoute: {
        ...testnet.yieldRoute,
        base: { ...testnet.yieldRoute.base, rpcUrl: url },
      },
    };

    const client = createPublicClient({ transport: http(url) });
    const deployment = yieldAccountDeployment(profile.yieldRoute.base);

    yield* Effect.promise(async () => {
      const hash = await createWalletClient({
        account: privateKeyToAccount(deployerSecret),
        transport: http(url),
      }).sendTransaction({
        chain: null,
        to: deterministicDeployer,
        data: deployment.data,
      });

      await client.waitForTransactionReceipt({ hash });
    });

    return BaseLedger.of({ profile, deployedAt: deployment.address, client });
  }),
);
