import { UnclaimedFundsId } from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ProposedSend = Schema.Union([
  Schema.Struct({
    destination: Schema.Literal("link"),
    amount: Schema.String,
    saveOnDevice: Schema.Boolean,
  }),
  Schema.Struct({
    destination: Schema.Literals(["username", "address"]),
    form: Schema.Struct({
      recipient: Schema.String,
      amount: Schema.String,
      memo: Schema.String,
    }),
  }),
]);

export type ProposedSend = typeof ProposedSend.Type;

declare module "@tanstack/react-router" {
  interface HistoryState {
    proposedSend?: typeof ProposedSend.Encoded;
    proposedRecovery?: string;
  }
}

export const proposedSendOf = (state: {
  readonly proposedSend?: typeof ProposedSend.Encoded;
}) =>
  Option.fromNullishOr(state.proposedSend).pipe(
    Option.flatMap(Schema.decodeOption(ProposedSend)),
  );

export const proposedRecoveryOf = (state: {
  readonly proposedRecovery?: string;
}) =>
  Option.fromNullishOr(state.proposedRecovery).pipe(
    Option.flatMap(Schema.decodeOption(UnclaimedFundsId)),
  );
