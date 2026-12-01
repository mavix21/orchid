ALTER TABLE "wallets" ADD COLUMN "depositCheckLedger" integer;--> statement-breakpoint
ALTER TABLE "wallets" ADD COLUMN "depositCheckClosedAt" timestamp with time zone;