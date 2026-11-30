import { deviceMayHoldWallet } from "@workspace/wallet";

import { markWalletOnDevice } from "./wallet-cookie";

export async function mayHoldWallet() {
  const mayHold = await deviceMayHoldWallet();

  if (!mayHold) markWalletOnDevice(false);

  return mayHold;
}
