import { execFileSync } from "node:child_process";
import * as Option from "effect/Option";
import { networkProfile } from "../src/contract/network-profile";
import {
  deterministicDeployer,
  yieldAccountDeployment,
} from "./yield-account-deployment";

const base = networkProfile.yieldRoute.base;
const deployment = yieldAccountDeployment(base);

if (!Option.contains(base.delegationImplementation, deployment.address))
  throw new Error(
    `The ${networkProfile.setting} profile names another implementation than ${deployment.address}`,
  );

execFileSync(
  "cast",
  [
    "send",
    deterministicDeployer,
    deployment.data,
    "--rpc-url",
    base.rpcUrl,
    ...process.argv.slice(2),
  ],
  { stdio: "inherit" },
);
