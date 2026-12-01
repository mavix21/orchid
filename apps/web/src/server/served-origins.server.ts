import { env } from "cloudflare:workers";

export const servedOrigins = () => env.PASSKEY_ORIGINS.split(",");
