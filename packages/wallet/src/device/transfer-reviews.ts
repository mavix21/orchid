import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type { Failed, Settled, TransferId } from "../contract";
import type { SealedDevice } from "./key-store";

export interface Reviews {
  readonly issued: Ref.Ref<Option.Option<string>>;
  readonly receiptsAwaitingCleanup: Map<TransferId, Settled | Failed>;
  readonly device: SealedDevice | undefined;
}

export const freshReviews = (device: SealedDevice | undefined): Reviews => ({
  issued: Ref.makeUnsafe(Option.none()),
  receiptsAwaitingCleanup: new Map(),
  device,
});
