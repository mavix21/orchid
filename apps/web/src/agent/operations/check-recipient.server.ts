import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import { BoundWallet } from "./bound-wallet.server";
import {
  RecipientView,
  recipientOf,
  recipientViewOf,
} from "./recipient-view.server";
import {
  Refusal,
  recipientRefusalOf,
  refused,
  unavailable,
} from "./refusal.server";
import { RecipientText } from "./transfer-input.server";

export const CheckRecipient = Tool.make("check_recipient", {
  description:
    "Check an Orchid @username or a Stellar address before proposing a payment. Tells whether an exchange needs a memo.",
  parameters: Schema.Struct({
    recipient: RecipientText.annotate({
      description:
        "An @username or a Stellar address, exactly as the user gave it",
    }),
  }),
  success: RecipientView,
  failure: Refusal,
  failureMode: "return",
  dependencies: [BoundWallet],
});

export const checkRecipient = Effect.fn("AgentTools.checkRecipient")(
  function* ({ recipient }: { readonly recipient: string }) {
    const wallet = yield* BoundWallet;
    const checked = recipientOf(recipient);

    if (Option.isNone(checked)) return yield* refused("invalid_address");

    const step = yield* wallet.checkRecipient(checked.value).pipe(unavailable);

    return yield* Match.value(step).pipe(
      Match.tag(
        "RecipientCheck",
        ({ recipient: found, exchange, memoRequired }) =>
          Effect.succeed(recipientViewOf(found, memoRequired, exchange)),
      ),
      Match.orElse((refusal) => Effect.fail(recipientRefusalOf(refusal))),
    );
  },
);
