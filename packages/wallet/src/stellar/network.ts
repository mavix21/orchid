import { baseAsset } from "../contract";
import { networkProfile } from "../contract/network-profile";
import { toStellarAsset } from "./assets";

export const networkPassphrase = networkProfile.stellar.passphrase;

export const network = networkProfile.setting;

export const testnetReset = Date.UTC(2026, 11, 16);

export function epochAt(time: number): string {
  return time < testnetReset ? "before-2026-12-16" : "2026-12-16";
}

export const usdc = toStellarAsset(baseAsset);

export const depositContract = usdc.contractId(networkPassphrase);

export const baseReserve = 5_000_000n;

export const baseFee = "100";
