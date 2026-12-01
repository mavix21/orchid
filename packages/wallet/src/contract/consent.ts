import * as Schema from "effect/Schema";
import { AssertionRefused, ChallengeRefused, NoBackup } from "./backup";
import { AccountAddress } from "./identity";

export class ConsentVerified extends Schema.TaggedClass<ConsentVerified>()(
  "ConsentVerified",
  { address: AccountAddress },
) {}

export const ConsentCheck = Schema.Union([
  ConsentVerified,
  NoBackup,
  AssertionRefused,
  ChallengeRefused,
]);

export type ConsentCheck = typeof ConsentCheck.Type;
