import { UsernameRecipient } from "@workspace/wallet";
import * as Option from "effect/Option";
import { expect, it } from "vitest";

import { recipientOf } from "../src/agent/operations/recipient-view.server";
import { ana } from "./agent-fixtures";

it("reads a username however it was capitalized", () => {
  expect(recipientOf("@Ana")).toEqual(
    Option.some(UsernameRecipient.make({ value: ana.username })),
  );
});
