import {
  AccountAddress,
  AddressRecipient,
  type CheckedRecipient,
  DestinationAddress,
  type ExternalRecipient,
  Profile,
  Username,
  UsernameRecipient,
} from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const RecipientView = Schema.Union([
  Schema.TaggedStruct("Wallet", {
    username: Username,
    address: AccountAddress,
  }),
  Schema.TaggedStruct("External", {
    address: Schema.String,
    exchange: Schema.optional(Schema.String),
    memoRequired: Schema.Boolean,
  }),
]);

export const recipientOf = (text: string): Option.Option<CheckedRecipient> => {
  const trimmed = text.trim();

  return Schema.decodeOption(Username)(
    trimmed.replace(/^@/u, "").toLowerCase(),
  ).pipe(
    Option.map((value) => UsernameRecipient.make({ value })),
    Option.orElse(() =>
      Schema.decodeOption(DestinationAddress)(trimmed).pipe(
        Option.map((value) => AddressRecipient.make({ value })),
      ),
    ),
  );
};

export const recipientViewOf = (
  recipient: Profile | ExternalRecipient,
  memoRequired: boolean,
  exchange: Option.Option<string>,
) =>
  recipient instanceof Profile
    ? RecipientView.members[0].make({
        username: recipient.username,
        address: recipient.address,
      })
    : RecipientView.members[1].make({
        address: recipient.address,
        ...Option.match(exchange, {
          onNone: () => ({}),
          onSome: (name) => ({ exchange: name }),
        }),
        memoRequired,
      });
