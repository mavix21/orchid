CREATE TABLE "sponsorship_commitments" (
	"network" text,
	"purpose" text NOT NULL,
	"reserves" integer NOT NULL,
	"dailyReserves" integer NOT NULL,
	"fee" bigint NOT NULL,
	"hash" text,
	"source" text NOT NULL,
	"sequence" bigint NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"opens" text,
	"admittedAt" timestamp with time zone NOT NULL,
	"releasedAt" timestamp with time zone,
	CONSTRAINT "sponsorship_commitments_pkey" PRIMARY KEY("network","hash"),
	CONSTRAINT "sponsorship_commitments_reserves" CHECK ("reserves" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sponsorship_commitments_unreleased" ON "sponsorship_commitments" ("network","purpose") WHERE "releasedAt" is null and "reserves" > 0;--> statement-breakpoint
CREATE INDEX "sponsorship_commitments_admitted" ON "sponsorship_commitments" ("admittedAt");--> statement-breakpoint
CREATE INDEX "sponsorship_commitments_released" ON "sponsorship_commitments" ("releasedAt");