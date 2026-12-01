import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const connectedAppOwners = pgTable("connected_app_owners", {
  address: text().primaryKey(),
  owner: text().notNull().unique(),
});

export const consentRequests = pgTable("consent_requests", {
  handleHash: text().primaryKey(),
  challenge: text(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});
