import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import type { PublicDeviceWallet } from "@workspace/wallet";

const walletCookie = "orchid-wallet";

export const walletHintCookie = "orchid-wallet-hint";

const kept = "Path=/; Max-Age=31536000; SameSite=Lax";

const cleared = "Path=/; Max-Age=0; SameSite=Lax";

export const deviceHoldsWallet = createIsomorphicFn()
  .server(() => getCookie(walletCookie) === "1")
  .client(() => document.cookie.split("; ").includes(`${walletCookie}=1`));

export function markWalletOnDevice(held: boolean) {
  document.cookie = held
    ? `${walletCookie}=1; ${kept}`
    : `${walletCookie}=; ${cleared}`;

  if (!held) document.cookie = `${walletHintCookie}=; ${cleared}`;
}

export function rememberDeviceWallet(wallet: PublicDeviceWallet) {
  markWalletOnDevice(true);
  document.cookie = `${walletHintCookie}=${wallet.address}.${wallet.backup ?? "none"}; ${kept}`;
}
