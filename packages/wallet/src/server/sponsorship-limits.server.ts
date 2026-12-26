import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

const Stroops = Schema.BigIntFromString.check(
  Schema.isGreaterThanOrEqualToBigInt(0n),
);

export const SponsorshipBudget = Schema.Struct({
  newSponsorship: Schema.Literals(["open", "paused"]),
  daily: Stroops,
  outstanding: Stroops,
  redemptionFloor: Stroops,
});

export type SponsorshipBudget = typeof SponsorshipBudget.Type;

export const SponsorshipLimits = Context.Reference<SponsorshipBudget>(
  "@workspace/wallet/server/SponsorshipLimits",
  {
    defaultValue: () => ({
      newSponsorship: "open",
      daily: 3_000_000_000n,
      outstanding: 50_000_000_000n,
      redemptionFloor: 2_000_000_000n,
    }),
  },
);
