import { type Asset, baseAsset, nativeAsset } from "../contract";
import { networkProfile } from "../contract/network-profile";
import { toStellarAsset } from "./assets";

export const networkPassphrase = networkProfile.stellar.passphrase;

export const network = networkProfile.setting;

export const usdc = toStellarAsset(baseAsset);

export const usdcContract = usdc.contractId(networkPassphrase);

const nativeContract =
  toStellarAsset(nativeAsset).contractId(networkPassphrase);

export const depositAssets: ReadonlyMap<string, Asset> = new Map([
  [usdcContract, baseAsset],
  [nativeContract, nativeAsset],
]);

export const baseReserve = 5_000_000n;

export const baseFee = "100";
