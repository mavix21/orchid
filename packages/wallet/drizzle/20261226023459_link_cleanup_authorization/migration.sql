ALTER TABLE "asset_orders" ADD COLUMN "linkCleanupEnvelope" text;--> statement-breakpoint
ALTER TABLE "asset_orders" ADD COLUMN "linkCleanupExpiresAt" timestamp with time zone;