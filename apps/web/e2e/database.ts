import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { e2eContainer, e2eDatabasePort, e2eDatabaseUrl } from "./checkout";

const migrations = fileURLToPath(
  import.meta.resolve("@workspace/wallet/migrate"),
);

const run = (
  command: string,
  args: ReadonlyArray<string>,
  env = {},
  input = "",
) =>
  spawnSync(command, args, {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
  });

export const required = (
  command: string,
  args: ReadonlyArray<string>,
  {
    env = {},
    input = "",
    failure = `${command} ${args.join(" ")} failed`,
  } = {},
) => {
  const result = run(command, args, env, input);

  if (result.status !== 0)
    throw new Error(`${failure}: ${result.stderr || result.stdout}`);

  return result.stdout;
};

const pause = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const acceptsConnections = async (attempts: number): Promise<boolean> => {
  if (attempts === 0) return false;

  const ready = run("docker", [
    "exec",
    e2eContainer,
    "pg_isready",
    "-h",
    "127.0.0.1",
    "-U",
    "orchid",
    "-d",
    "orchid",
  ]);

  if (ready.status === 0) return true;

  await pause(500);

  return acceptsConnections(attempts - 1);
};

export default async function startE2eDatabase() {
  run("docker", ["rm", "-f", e2eContainer]);
  required("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    e2eContainer,
    "-e",
    "POSTGRES_USER=orchid",
    "-e",
    "POSTGRES_PASSWORD=orchid-local",
    "-e",
    "POSTGRES_DB=orchid",
    "-p",
    `127.0.0.1:${e2eDatabasePort}:5432`,
    "postgres:17.12",
  ]);

  if (!(await acceptsConnections(60)))
    throw new Error(`${e2eContainer} did not accept connections`);

  required("bun", [migrations], {
    env: { DATABASE_URL_UNPOOLED: e2eDatabaseUrl },
  });

  return () => {
    run("docker", ["stop", e2eContainer]);
  };
}
