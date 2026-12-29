import { makeSwapEffects } from "@workspace/wallet";

import { deviceKeyStore, sealedDevice } from "./client";
import { devicePorts } from "./device-ports";

export const swapEffects = makeSwapEffects(
  devicePorts.swaps,
  deviceKeyStore,
  sealedDevice,
);
