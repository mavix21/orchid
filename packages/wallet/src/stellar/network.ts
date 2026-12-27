import { type Asset, baseAsset } from "../contract";
import { networkProfile } from "../contract/network-profile";
import { toStellarAsset } from "./assets";

export const networkPassphrase = networkProfile.stellar.passphrase;

export const network = networkProfile.setting;

export const usdc = toStellarAsset(baseAsset);

export const assetContract = (asset: Asset) =>
  toStellarAsset(asset).contractId(networkPassphrase);

export const usdcContract = assetContract(baseAsset);

export const baseReserve = 5_000_000n;

export const baseFee = "100";
