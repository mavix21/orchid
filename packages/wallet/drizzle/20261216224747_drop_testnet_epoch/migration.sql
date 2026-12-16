DELETE FROM "deposit_cursors" AS "extra" USING "deposit_cursors" AS "kept" WHERE "extra"."network" = "kept"."network" AND "extra"."contractId" = "kept"."contractId" AND ("extra"."ledger", "extra"."testnetEpoch") > ("kept"."ledger", "kept"."testnetEpoch");--> statement-breakpoint
DELETE FROM "deposits" AS "extra" USING "deposits" AS "kept" WHERE "extra"."network" = "kept"."network" AND "extra"."eventId" = "kept"."eventId" AND ("extra"."createdAt", "extra"."id") > ("kept"."createdAt", "kept"."id");--> statement-breakpoint
DELETE FROM "trustlines" AS "extra" USING "trustlines" AS "kept" WHERE "extra"."address" = "kept"."address" AND "extra"."network" = "kept"."network" AND "extra"."code" = "kept"."code" AND "extra"."issuer" = "kept"."issuer" AND ("extra"."openedAt", "extra"."testnetEpoch") > ("kept"."openedAt", "kept"."testnetEpoch");--> statement-breakpoint
ALTER TABLE "transfers" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "wallets" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "asset_orders" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "trustlines" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "deposit_cursors" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "deposits" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "payment_requests" DROP COLUMN "testnetEpoch";--> statement-breakpoint
ALTER TABLE "trustlines" ADD PRIMARY KEY ("address","network","code","issuer");--> statement-breakpoint
ALTER TABLE "deposit_cursors" ADD PRIMARY KEY ("network","contractId");--> statement-breakpoint
CREATE UNIQUE INDEX "transfers_one_in_flight" ON "transfers" ("sender","network") WHERE "status" = 'authorized';--> statement-breakpoint
CREATE UNIQUE INDEX "asset_orders_one_in_flight" ON "asset_orders" ("wallet","network") WHERE "status" = 'authorized' and "wallet" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "deposits_event" ON "deposits" ("network","eventId");--> statement-breakpoint
CREATE INDEX "payment_requests_open" ON "payment_requests" ("requester","network","createdAt") WHERE "status" = 'open';