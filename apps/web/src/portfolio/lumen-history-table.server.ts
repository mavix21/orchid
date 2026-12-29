import { bigint, doublePrecision, pgTable, text } from "drizzle-orm/pg-core";

export const priceHistory = pgTable("price_history", {
  product: text().primaryKey(),
  closes: doublePrecision().array().notNull(),
  refreshAt: bigint({ mode: "number" }).notNull(),
});
