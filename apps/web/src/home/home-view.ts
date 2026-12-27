import * as Schema from "effect/Schema";

export const HomeSearch = Schema.Struct({
  view: Schema.optional(Schema.Literal("portfolio")),
});

export type HomeView = "wallet" | "portfolio";

export const homeViewOf = ({ view }: typeof HomeSearch.Type): HomeView =>
  view ?? "wallet";

export const portfolioSearch = HomeSearch.make({ view: "portfolio" });

export const matchesHomeView = { exact: true, includeSearch: true };
