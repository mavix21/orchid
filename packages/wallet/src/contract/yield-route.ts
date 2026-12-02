import * as Schema from "effect/Schema";

export const YieldRouteCheck = Schema.Literals([
  "stellar_network",
  "stellar_contracts",
  "stellar_usdc",
  "stellar_bridge",
  "base_network",
  "base_usdc",
  "base_bridge",
  "vault_asset",
  "vault_previews",
  "route_quote",
  "delegation_implementation",
]);

export type YieldRouteCheck = typeof YieldRouteCheck.Type;

export class YieldRouteVerified extends Schema.TaggedClass<YieldRouteVerified>()(
  "YieldRouteVerified",
  { delegationImplementation: Schema.Literals(["available", "unavailable"]) },
) {}

export class YieldRouteMismatched extends Schema.TaggedClass<YieldRouteMismatched>()(
  "YieldRouteMismatched",
  { check: YieldRouteCheck },
) {}

export class YieldRouteIncomplete extends Schema.TaggedClass<YieldRouteIncomplete>()(
  "YieldRouteIncomplete",
  { check: YieldRouteCheck },
) {}

export class YieldRouteUnreachable extends Schema.TaggedClass<YieldRouteUnreachable>()(
  "YieldRouteUnreachable",
  {},
) {}

export class YieldRouteDisabled extends Schema.TaggedClass<YieldRouteDisabled>()(
  "YieldRouteDisabled",
  {},
) {}

export const YieldAvailability = Schema.Union([
  YieldRouteVerified,
  YieldRouteMismatched,
  YieldRouteIncomplete,
  YieldRouteUnreachable,
  YieldRouteDisabled,
]);

export type YieldAvailability = typeof YieldAvailability.Type;

export type YieldRouteFault =
  | YieldRouteMismatched
  | YieldRouteIncomplete
  | YieldRouteUnreachable;
