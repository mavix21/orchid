import {
  AssertionRefused,
  ChallengeIssued,
  ChallengeRefused,
  NoBackup,
} from "@workspace/wallet";
import * as Schema from "effect/Schema";

export const ConsentHandle = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
).pipe(Schema.brand("ConsentHandle"));

export type ConsentHandle = typeof ConsentHandle.Type;

export class ConsentApproved extends Schema.TaggedClass<ConsentApproved>()(
  "ConsentApproved",
  { redirectTo: Schema.String },
) {}

export class ConsentLapsed extends Schema.TaggedClass<ConsentLapsed>()(
  "ConsentLapsed",
  {},
) {}

export const ConsentStep = Schema.Union([
  ConsentApproved,
  ConsentLapsed,
  NoBackup,
  AssertionRefused,
  ChallengeRefused,
]);

export type ConsentStep = typeof ConsentStep.Type;

export class ConsentShown extends Schema.TaggedClass<ConsentShown>()(
  "ConsentShown",
  {
    handle: ConsentHandle,
    clientName: Schema.String,
    clientDomain: Schema.OptionFromNullOr(Schema.String),
    redirectHost: Schema.String,
    redirectIsLoopback: Schema.Boolean,
  },
) {}

export class ConsentDeclined extends Schema.TaggedClass<ConsentDeclined>()(
  "ConsentDeclined",
  { redirectTo: Schema.String },
) {}

export class ConsentUnavailable extends Schema.TaggedClass<ConsentUnavailable>()(
  "ConsentUnavailable",
  {},
) {}

export const ChallengeConsentStep = Schema.Union([
  ChallengeIssued,
  ConsentLapsed,
]);

export const OpenConsentStep = Schema.Union([ConsentShown, ConsentUnavailable]);

export type OpenConsentStep = typeof OpenConsentStep.Type;

export const DenyConsentStep = Schema.Union([ConsentDeclined, ConsentLapsed]);

export type DenyConsentStep = typeof DenyConsentStep.Type;

export const ConsentSearch = Schema.String.check(
  Schema.isMaxLength(8192),
  Schema.isPattern(/^\?[^#]*$/u),
);
