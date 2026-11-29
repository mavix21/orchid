import { UnclaimedFundsId } from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

declare module "@tanstack/react-router" {
  interface HistoryState {
    takeBack?: string;
  }
}

export const takeBackOf = (state: { readonly takeBack?: string }) =>
  Option.fromNullishOr(state.takeBack).pipe(
    Option.flatMap(Schema.decodeOption(UnclaimedFundsId)),
  );
