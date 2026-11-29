import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const PrefilledSend = Schema.Union([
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

export type PrefilledSend = typeof PrefilledSend.Encoded;

declare module "@tanstack/react-router" {
  interface HistoryState {
    prefilledSend?: PrefilledSend;
  }
}

export const prefilledSendOf = (state: {
  readonly prefilledSend?: PrefilledSend;
}) =>
  Option.fromNullishOr(state.prefilledSend).pipe(
    Option.flatMap(Schema.decodeOption(PrefilledSend)),
  );
