ALTER TABLE "channel_leases" ADD COLUMN "leasedFor" text;--> statement-breakpoint
ALTER TABLE "channel_leases" ADD COLUMN "drafts" integer DEFAULT 1 NOT NULL;