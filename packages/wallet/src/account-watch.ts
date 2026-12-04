import type { AccountAddress } from "./contract";
import { watchStellarAccount } from "./stellar/account-watch";

export type AccountWatch = (
  address: AccountAddress,
  changed: (movedLedger?: number) => void,
) => () => void;

export const watchAccount: AccountWatch = watchStellarAccount;
