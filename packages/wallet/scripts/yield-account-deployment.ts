import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as Schema from "effect/Schema";
import { concat, encodeDeployData, getCreate2Address, zeroHash } from "viem";
import type { BaseRouteProfile } from "../src/contract/network-profile";

export const deterministicDeployer =
  "0x4e59b44847b379578588920ca78fbf26c0b4956c";

const contractsDirectory = new URL("../contracts/", import.meta.url);

const Artifact = Schema.fromJsonString(
  Schema.Struct({
    bytecode: Schema.Struct({
      object: Schema.TemplateLiteral(["0x", Schema.String]),
    }),
  }),
);

const constructorAbi = [
  {
    type: "constructor",
    inputs: [
      { name: "chain_", type: "uint256" },
      { name: "usdc_", type: "address" },
      { name: "vault_", type: "address" },
      { name: "tokenMessenger_", type: "address" },
      { name: "messageTransmitter_", type: "address" },
    ],
    stateMutability: "nonpayable",
  },
] as const;

export const yieldAccountDeployment = (base: BaseRouteProfile) => {
  execFileSync("forge", ["build", "--quiet"], { cwd: contractsDirectory });

  const artifact = Schema.decodeSync(Artifact)(
    readFileSync(
      new URL(
        "out/OrchidYieldAccount.sol/OrchidYieldAccount.json",
        contractsDirectory,
      ),
      "utf8",
    ),
  );

  const initCode = encodeDeployData({
    abi: constructorAbi,
    bytecode: artifact.bytecode.object,
    args: [
      BigInt(base.chainId),
      base.usdc,
      base.vault,
      base.tokenMessenger,
      base.messageTransmitter,
    ],
  });

  return {
    address: getCreate2Address({
      from: deterministicDeployer,
      salt: zeroHash,
      bytecode: initCode,
    }),
    data: concat([zeroHash, initCode]),
  };
};
