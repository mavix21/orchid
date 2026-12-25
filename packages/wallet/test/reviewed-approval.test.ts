import { expect, it } from "@effect/vitest";
import { Keypair } from "@stellar/stellar-sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type Approval, PositiveAmount, SigningRequest } from "../src/contract";
import type { AssertionCeremony } from "../src/device/assertion";
import {
  Reserved,
  approveReviewed,
  signWithPhrase,
} from "../src/device/reviewed-approval";
import { signingPayload } from "../src/stellar/envelopes";
import { nowSeconds } from "./device-fixtures";
import { approvingDevice, installSealedWallet } from "./sealed-wallet-fixtures";
import { sendActors } from "./stellar-device-fixtures";

const actors = sendActors();
const amount = Schema.decodeSync(PositiveAmount)("10000000");

it.live.each([
  {
    name: "signs the reviewed envelope",
    lapses: false,
    withheld: undefined,
    verifiedSignatures: [true],
  },
  {
    name: "releases nothing when the envelope changes during the prompt",
    lapses: true,
    withheld: "DraftRejected",
    verifiedSignatures: [],
  },
])("$name", ({ lapses, withheld, verifiedSignatures }) =>
  Effect.gen(function* () {
    const { auth, record } = yield* installSealedWallet(actors.wallet);

    const request = new SigningRequest({
      envelope: actors.payment({ to: actors.pedro, amount }),
      expiresAt: DateTime.makeUnsafe((nowSeconds() + 120) * 1000),
    });

    const released: Array<Approval> = [];
    let prompted = false;

    const ceremony: AssertionCeremony = {
      assert: (assertion) =>
        Effect.sync(() => {
          prompted = true;
        }).pipe(Effect.andThen(auth.assertions.assert(assertion))),
    };

    const outcome = yield* approveReviewed(
      { ...approvingDevice(auth), ceremony },
      {
        record,
        request,
        sign: signWithPhrase,
        holds: () => Effect.sync(() => !(lapses && prompted)),
        reserve: (wallet) =>
          Effect.succeed(new Reserved({ reservation: wallet })),
        unreserve: () => Effect.void,
        release: (approval) =>
          Effect.sync(() => {
            released.push(approval);
          }),
      },
    );

    expect(outcome?._tag).toBe(withheld);
    expect(
      released.map((approval) =>
        Keypair.fromPublicKey(actors.sender).verify(
          signingPayload(request.envelope),
          Buffer.from(approval.signature),
        ),
      ),
    ).toEqual(verifiedSignatures);
  }),
);
