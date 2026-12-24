import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const checkoutPath = fileURLToPath(new URL("../../../", import.meta.url));

const checkoutHash = createHash("sha256").update(checkoutPath).digest();

const portOffset = checkoutHash.readUInt16BE(0) % 1000;

export const previewPort = 21_000 + portOffset;

export const previewOrigin = `http://localhost:${previewPort}`;

export const e2eDatabasePort = 22_000 + portOffset;

export const e2eDatabaseUrl = `postgres://orchid:orchid-local@127.0.0.1:${e2eDatabasePort}/orchid`;

export const e2eContainer = `orchid-e2e-database-${checkoutHash.toString("hex", 0, 6)}`;
