import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AccountAddress } from "../contract";
import { Chain, type ChainUnreachable, type Sealed } from "./Chain.server";
import type { SponsorshipChain } from "./chain-sponsorship.server";
import {
  type Admission,
  Sponsorships,
  reserveSponsorship,
} from "./Sponsorships.server";
import { SponsorshipLimits } from "./sponsorship-limits.server";
import type { StoreFailure } from "./store-failure.server";

export const sponsorshipFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const sponsorships = yield* Sponsorships;
  const budget = yield* SponsorshipLimits;

  const reconciledCapacity = Effect.gen(function* () {
    const commitmentOf = chain.sponsorshipCommitment;

    const unrecorded = yield* sponsorships.unrecorded(commitmentOf);

    const capacity = yield* chain.sponsorshipCapacity([
      ...(yield* sponsorships.unreleased),
      ...unrecorded,
    ]);

    return { ...capacity, commitmentOf, unrecorded };
  });

  const refusal = Effect.fn("Wallet.sponsorshipRefusal")(function* (
    kind: keyof SponsorshipChain["sponsoredReserves"],
  ) {
    return yield* sponsorships.checkNew(
      chain.sponsoredReserves[kind],
      kind === "opening" ? "signup" : "optional",
      yield* reconciledCapacity,
      budget,
    );
  });

  const admission = Effect.fn("Wallet.sponsorshipAdmission")(function* (
    purpose: string,
    sealed: Sealed,
    opens: Option.Option<AccountAddress> = Option.none(),
  ): Effect.fn.Return<Admission, StoreFailure | ChainUnreachable> {
    const commitment = chain.sponsorshipCommitment(sealed.envelope);

    if (commitment.reserves === 0) return () => Effect.void;

    const capacity = yield* reconciledCapacity;

    yield* sponsorships.release(capacity.released, capacity.closedAt);

    return (tx, exposure) =>
      reserveSponsorship(
        tx,
        { purpose, sealed, commitment, opens },
        exposure,
        capacity,
        budget,
      );
  });

  return { refusal, admission };
});
