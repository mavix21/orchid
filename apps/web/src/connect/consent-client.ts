import {
  type PasskeyChallenge,
  confirmPasskeyConsent,
} from "@workspace/wallet";

import { sealedDevice } from "@/wallet/client";

import type { ConsentHandle } from "./consent-steps";
import {
  approveConsent,
  consentChallenge,
  denyConsent,
  openConsent,
} from "./consent.functions";

export const consentEffects = {
  challenge: consentChallenge,
  approve: (handle: ConsentHandle, issued: PasskeyChallenge) =>
    confirmPasskeyConsent(sealedDevice, issued, (assertion) =>
      approveConsent(handle, assertion),
    ),
};

export { denyConsent, openConsent };
