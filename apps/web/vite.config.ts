import { createHash } from "node:crypto";
import * as Match from "effect/Match";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { paraglideVitePlugin } from "@inlang/paraglide-js";

function walletBoundaryProbe(): Plugin {
  return {
    name: "wallet-boundary-probe",
    transform(code, id) {
      const probe = process.env.ORCHID_WALLET_BOUNDARY_PROBE;

      if (!probe || !id.endsWith("/src/routes/index.tsx")) return;

      const source = Match.value(probe).pipe(
        Match.when(
          "relative",
          () => "../../../../packages/wallet/src/device/boundary.fixture",
        ),
        Match.when("transport", () => "../wallet/port.functions"),
        Match.when(
          "private",
          () => "@workspace/wallet/src/server/index.server",
        ),
        Match.orElse(() => "@workspace/wallet/server"),
      );

      const symbol = probe === "transport" ? "port" : "WalletSettings";

      return `${code}\nimport { ${symbol} as boundaryValue } from "${source}"; console.log(boundaryValue);`;
    },
  };
}

const builtServerFnIdsModule = "virtual:orchid/built-server-fn-ids";

function builtServerFnIds() {
  const ids = new Set<string>();

  const plugin: Plugin = {
    name: "built-server-fn-ids",
    resolveId(id) {
      if (id === builtServerFnIdsModule) return `\0${builtServerFnIdsModule}`;
    },
    load(id) {
      if (id === `\0${builtServerFnIdsModule}`)
        return `export const builtServerFnIds = new Set(${JSON.stringify([...ids])});`;
    },
  };

  const generateFunctionId = ({
    filename,
    functionName,
  }: {
    filename: string;
    functionName: string;
  }) => {
    const id = createHash("sha256")
      .update(`${filename}--${functionName}`)
      .digest("hex");

    ids.add(id);

    return id;
  };

  return { plugin, generateFunctionId };
}

const config = defineConfig(({ command, mode, isPreview }) => {
  if (command === "serve" && mode === "neon") {
    const { DATABASE_URL_UNPOOLED } = loadEnv(
      mode,
      new URL("../../", import.meta.url).pathname,
      "DATABASE_URL_UNPOOLED",
    );

    if (
      DATABASE_URL_UNPOOLED &&
      !process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE
    ) {
      process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
        DATABASE_URL_UNPOOLED;
    }
  }

  const phoneOrigin =
    command === "serve" && !isPreview && process.env.ORCHID_PHONE_ORIGIN
      ? new URL(process.env.ORCHID_PHONE_ORIGIN)
      : undefined;

  const serverFnIds = builtServerFnIds();

  return {
    resolve: { tsconfigPaths: true },
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              chunkFileNames: "assets/[hash].js",
              codeSplitting: {
                groups: [
                  {
                    name: "react",
                    test: /node_modules\/(?:react|react-dom|scheduler)\//,
                  },
                  { name: "router", test: /node_modules\/@tanstack\// },
                  { name: "effect", test: /node_modules\/effect\// },
                  {
                    name: "messages",
                    test: /src\/paraglide\/messages\//,
                    minShareCount: 4,
                  },
                ],
              },
            },
          },
        },
      },
    },
    ...(phoneOrigin && {
      server: {
        allowedHosts: [phoneOrigin.hostname],
        hmr: { protocol: "wss", clientPort: Number(phoneOrigin.port) },
      },
    }),
    plugins: [
      walletBoundaryProbe(),
      serverFnIds.plugin,
      paraglideVitePlugin({ project: "./project.inlang" }),
      cloudflare({
        viteEnvironment: { name: "ssr" },
        ...(phoneOrigin && {
          config: {
            vars: {
              PASSKEY_ORIGINS: `http://localhost:3000,${phoneOrigin.origin}`,
            },
          },
        }),
      }),
      tailwindcss(),
      tanstackStart({
        serverFns: { generateFunctionId: serverFnIds.generateFunctionId },
        importProtection: { include: ["src/**", "**/packages/wallet/src/**"] },
        router: {
          quoteStyle: "double",
          semicolons: true,
          codeSplittingOptions: {
            defaultBehavior: [
              ["component", "pendingComponent", "loader"],
              ["errorComponent"],
              ["notFoundComponent"],
            ],
          },
        },
      }),
      viteReact(),
    ],
  };
});

export default config;
