import {
  makePaymentRequestEffects,
  makeRequestPaymentEffects,
} from "@workspace/wallet";

import { deviceKeyStore, sealedDevice } from "./client";
import { devicePorts } from "./device-ports";

export const paymentRequestEffects = makePaymentRequestEffects(
  devicePorts.requests,
  deviceKeyStore,
);

export const requestPaymentEffects = makeRequestPaymentEffects(
  devicePorts.wallet,
  devicePorts.requests,
  deviceKeyStore,
  sealedDevice,
);
