import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type AccountAddress, SponsorshipUnavailable } from "../contract";
import { Chain, type ChainUnreachable, type Sealed } from "./Chain.server";
import type { SponsorshipChain } from "./chain-sponsorship.server";
import {
  type Admission,
  Sponsorships,
  checkSponsorship,
  reserveSponsorship,
} from "./Sponsorships.server";
import { SponsorshipLimits } from "./sponsorship-limits.server";
import type { StoreFailure } from "./store-failure.server";

export const sponsorshipFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const sponsorships = yield* Sponsorships;
  const budget = yield* SponsorshipLimits;

  const currentCapacity = Effect.gen(function* () {
    const capacity = yield* chain.sponsorshipCapacity(
      yield* sponsorships.unreleased,
    );

    yield* sponsorships.release(capacity.released, capacity.closedAt);

    return capacity;
  });

  const refusal = Effect.fn("Wallet.sponsorshipRefusal")(function* (
    kind: keyof SponsorshipChain["sponsoredReserves"],
  ) {
    const reserves = chain.sponsoredReserves[kind];
    const capacity = yield* currentCapacity;
    const use = yield* sponsorships.use(capacity.closedAt);

    return yield* checkSponsorship(
      { reserves, fee: 0n, exposure: "new" },
      use,
      capacity,
      budget,
    ).pipe(
      Effect.match({
        onFailure: () => Option.some(new SponsorshipUnavailable()),
        onSuccess: () => Option.none<SponsorshipUnavailable>(),
      }),
    );
  });

  const admission = Effect.fn("Wallet.sponsorshipAdmission")(function* (
    purpose: string,
    sealed: Sealed,
    opens: Option.Option<AccountAddress> = Option.none(),
  ): Effect.fn.Return<Admission, StoreFailure | ChainUnreachable> {
    const commitment = chain.sponsorshipCommitment(sealed);

    if (commitment.reserves === 0) return () => Effect.void;

    const capacity = yield* currentCapacity;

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
