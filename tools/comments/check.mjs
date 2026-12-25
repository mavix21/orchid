import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseSync } from "oxc-parser";

const generatedFiles = new Set([
  "apps/web/src/routeTree.gen.ts",
  "apps/web/worker-configuration.d.ts",
]);

const listedFiles = (...options) =>
  new Set(
    execFileSync("git", ["ls-files", ...options, "-z"], {
      encoding: "utf8",
    }).split("\0"),
  );

const presentFiles = listedFiles(
  "--cached",
  "--others",
  "--exclude-standard",
).difference(listedFiles("--deleted"));

for (const filename of presentFiles) {
  if (!/\.[cm]?[jt]sx?$/.test(filename) || generatedFiles.has(filename))
    continue;

  const source = await readFile(filename, "utf8");
  const parsed = parseSync(filename, source);

  for (const comment of parsed.comments) {
    if (source.startsWith("#!", comment.start)) continue;

    const line = source.slice(0, comment.start).split("\n").length;

    console.error(`${filename}:${line}: Code comments are forbidden.`);
    process.exitCode = 1;
  }
}
