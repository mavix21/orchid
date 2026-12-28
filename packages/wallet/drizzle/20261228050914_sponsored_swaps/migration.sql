CREATE TABLE "swaps" (
	"id" text PRIMARY KEY,
	"wallet" text NOT NULL,
	"network" text NOT NULL,
	"terms" text NOT NULL,
	"draft" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"envelope" text,
	"hash" text,
	"received" bigint,
	"failure" text,
	"concludedAt" timestamp with time zone,
	"sweepCheckedAt" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "swaps_draft" ON "swaps" ("network","draft");--> statement-breakpoint
CREATE UNIQUE INDEX "swaps_one_in_flight" ON "swaps" ("wallet","network") WHERE "hash" is not null and "concludedAt" is null;--> statement-breakpoint
ALTER TABLE "swaps" ADD CONSTRAINT "swaps_wallet_wallets_address_fkey" FOREIGN KEY ("wallet") REFERENCES "wallets"("address");