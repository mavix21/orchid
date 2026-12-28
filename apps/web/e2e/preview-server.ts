import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  fundedTestnetKeypair,
  generatedLinkCleanupKeys,
  generatedSecret,
  openChannels,
  openSandboxPartner,
} from "@workspace/wallet/testnet";

import { previewOrigin, previewPort } from "./checkout";

const humanCheckTestKeys = {
  TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
};

const previewSecretsFile = fileURLToPath(
  new URL("../dist/server/.dev.vars", import.meta.url),
);

const fundedTestnetSecrets = async () => {
  const [reserveSponsor, feePayer] = await Promise.all([
    fundedTestnetKeypair(),
    fundedTestnetKeypair(),
  ]);

  const sponsorKeys = {
    address: reserveSponsor.publicKey(),
    secret: reserveSponsor.secret(),
  };

  const feePayerKeys = {
    address: feePayer.publicKey(),
    secret: feePayer.secret(),
  };

  const channelSecret = generatedSecret();
  const linkCleanupKeys = generatedLinkCleanupKeys();

  await Promise.all([
    openChannels(sponsorKeys, feePayerKeys, channelSecret),
    openSandboxPartner(sponsorKeys, feePayerKeys, channelSecret),
  ]);

  return {
    RESERVE_SPONSOR_ADDRESS: sponsorKeys.address,
    RESERVE_SPONSOR_SECRET: sponsorKeys.secret,
    FEE_PAYER_ADDRESS: feePayerKeys.address,
    FEE_PAYER_SECRET: feePayerKeys.secret,
    CHANNEL_SECRET: channelSecret,
    LINK_CLEANUP_SECRET: linkCleanupKeys.secret,
    LINK_CLEANUP_FALLBACK_ADDRESS: linkCleanupKeys.fallbackAddress,
  };
};

const runScript = (script: string[]) =>
  new Promise<number>((resolve, reject) => {
    spawn(process.execPath, ["run", ...script], {
      stdio: "inherit",
      env: process.env,
    })
      .on("error", reject)
      .on("exit", (code) => resolve(code ?? 1));
  });

const [secrets, buildExitCode] = await Promise.all([
  fundedTestnetSecrets(),
  runScript(["build"]),
]);

if (buildExitCode !== 0) process.exit(buildExitCode);

const previewSecrets = {
  ...secrets,
  ...humanCheckTestKeys,
  PASSKEY_ORIGINS: previewOrigin,
  SESSION_SECRET: randomBytes(32).toString("base64url"),
  BASE_RELAYER_SECRET: `0x${randomBytes(32).toString("hex")}`,
};

await writeFile(
  previewSecretsFile,
  Object.entries(previewSecrets)
    .map(([name, value]) => `${name}=${value}\n`)
    .join(""),
);

process.exit(
  await runScript(["preview", "--port", String(previewPort), "--strictPort"]),
);
