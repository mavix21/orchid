import { sql } from "drizzle-orm";
import { check, date, integer, pgTable, text } from "drizzle-orm/pg-core";

export const agentTurns = pgTable(
  "agent_turns",
  {
    address: text().primaryKey(),
    day: date({ mode: "string" }).notNull(),
    turns: integer().notNull(),
  },
  (table) => [check("agent_turns_positive", sql`${table.turns} > 0`)],
);

export const agentSpend = pgTable(
  "agent_spend",
  {
    day: date({ mode: "string" }).primaryKey(),
    reservedMicrodollars: integer().notNull(),
  },
  (table) => [
    check("agent_spend_not_negative", sql`${table.reservedMicrodollars} >= 0`),
  ],
);
