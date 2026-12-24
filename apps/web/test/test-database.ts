import { testDatabase } from "@workspace/wallet/test-database";

export const dbLayer = testDatabase("web").layer;
