import { makeSavingsEffects } from "@workspace/wallet";

import { deviceKeyStore, sealedDevice } from "@/wallet/client";

import { savingsPort } from "./savings.functions";

export const savingsEffects = makeSavingsEffects(
  savingsPort,
  deviceKeyStore,
  sealedDevice,
);
