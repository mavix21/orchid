import type { SigningScheme } from "../device/signing-scheme";
import { signingPayload } from "./envelopes";
import { address } from "./link-key";

export const stellarSigningScheme: SigningScheme = {
  derivationPath: "m/44'/148'/0'",
  address,
  signingPayload,
};
