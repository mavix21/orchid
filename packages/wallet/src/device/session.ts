import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import {
  ChallengeIssued,
  type PasskeyChallenge,
  type WalletPort,
} from "../contract";
import { assertedEntry } from "./asserted-entry";
import type { SealedDevice } from "./key-store";
import { SessionConfirmed } from "./outcomes";

export function deviceSession(
  port: Pick<WalletPort, "sessionChallenge" | "beginSession">,
  device: SealedDevice | undefined,
) {
  const challenge = Effect.fn("Device.sessionChallenge")(function* () {
    return new ChallengeIssued({ challenge: yield* port.sessionChallenge() });
  });

  const confirm = Effect.fn("Device.confirmSession")(function* (
    issued: PasskeyChallenge,
  ) {
    return yield* assertedEntry(device, issued, (assertion) =>
      port.beginSession(assertion).pipe(
        Effect.map((step) =>
          Match.valueTags(step, {
            SessionBegun: () => new SessionConfirmed(),
            NoBackup: (refusal) => refusal,
            AssertionRefused: (refusal) => refusal,
            ChallengeRefused: (refusal) => refusal,
          }),
        ),
      ),
    );
  });

  return { challenge, confirm };
}
