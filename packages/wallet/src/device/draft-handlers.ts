import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type {
  TransferDraft,
  TransferOrder,
  WalletUnavailable,
} from "../contract";
import type { KeyStoreUnavailable, PublicDeviceWallet } from "./key-store";
import type { SendOutcome } from "./outcomes";

export type DraftHandler<D> = (
  wallet: PublicDeviceWallet,
  order: TransferOrder,
  draft: TransferDraft,
  refreshed: boolean,
) => Effect.Effect<
  Option.Option<D | SendOutcome>,
  WalletUnavailable | KeyStoreUnavailable
>;
