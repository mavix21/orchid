import { Profile, Username } from "@workspace/wallet";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import {
  PaidCounterparts,
  type RiskFlag,
  paidCounterpartsOf,
  recipientRisks,
} from "../src/agent/operations/risks.server";
import { ana, failedPayment } from "./agent-fixtures";

const paidAna = new PaidCounterparts({ usernames: ["ana"], addresses: [] });

it.each<{
  name: string;
  username: string;
  paid: PaidCounterparts;
  risks: ReadonlyArray<RiskFlag>;
}>([
  {
    name: "trusts a recipient paid before",
    username: "ana",
    paid: paidAna,
    risks: [],
  },
  {
    name: "flags a username one letter away from one paid before",
    username: "ana_",
    paid: paidAna,
    risks: ["first_payment", "lookalike_username"],
  },
  {
    name: "flags a new recipient",
    username: "pedro",
    paid: paidAna,
    risks: ["first_payment"],
  },
  {
    name: "flags a recipient whose only payment failed",
    username: "ana",
    paid: paidCounterpartsOf([failedPayment]),
    risks: ["first_payment"],
  },
])("$name", ({ username, paid, risks }) => {
  expect(
    recipientRisks(
      new Profile({
        username: Schema.decodeSync(Username)(username),
        address: ana.address,
      }),
      paid,
    ),
  ).toEqual(risks);
});
