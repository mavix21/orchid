import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import {
  ChallengeRefused,
  InvalidResponse,
  type EnrollStep,
  type OpenStep,
  type SponsorshipUnavailable,
  type UsernameTaken,
  type WalletPort,
  type WalletUnavailable,
} from "../contract";
import {
  type Awaiting,
  addressOf,
  claimOf,
  isCreated,
  standingOfReview,
  usernameOf,
} from "./enrollment-state";
import { OpeningReview } from "./outcomes";

const requestDraft = (
  port: Pick<WalletPort, "open" | "enroll">,
  current: Awaiting,
): Effect.Effect<OpenStep | EnrollStep, WalletUnavailable> =>
  !isCreated(current) && Option.isSome(current.released)
    ? port.enroll(current.enrollment, current.released.value)
    : port.open(claimOf(current), Option.none());

export const enrollmentReviewRequest = (
  port: Pick<WalletPort, "open" | "enroll">,
) =>
  Effect.fn("Device.requestEnrollmentReview")(function* (
    current: Awaiting,
    redrafted: boolean,
  ): Effect.fn.Return<
    | OpeningReview
    | UsernameTaken
    | ChallengeRefused
    | SponsorshipUnavailable
    | InvalidResponse,
    WalletUnavailable
  > {
    const step = yield* requestDraft(port, current);

    const unexpected = () => Effect.succeed(new InvalidResponse());

    return yield* Match.valueTags(step, {
      OpeningDraft: (draft) => {
        const review = new OpeningReview({
          username: usernameOf(current),
          address: addressOf(current),
          draft,
          redrafted,
        });

        return Effect.map(standingOfReview(current, review), (standing) =>
          standing === "current" ? review : new InvalidResponse(),
        );
      },
      UsernameTaken: Effect.succeed,
      ChallengeRefused: Effect.succeed,
      SponsorshipUnavailable: Effect.succeed,
      RegistrationRefused: unexpected,
      HumanCheckRefused: () => Effect.succeed(new ChallengeRefused()),
      OpeningPending: unexpected,
      Opened: unexpected,
      AddressBound: unexpected,
      InvalidAddress: unexpected,
      NotSponsored: unexpected,
    });
  });
