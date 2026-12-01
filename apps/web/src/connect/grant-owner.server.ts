import { env } from "cloudflare:workers";
import type { AccountAddress } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const encoder = new TextEncoder();

const encodeBytes = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

export const grantOwnerOf = (address: AccountAddress) =>
  Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );

    const mac = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`connected-app:${address}`),
    );

    return encodeBytes(new Uint8Array(mac));
  });
