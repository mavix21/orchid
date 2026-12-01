CREATE TABLE "connected_app_owners" (
	"address" text PRIMARY KEY,
	"owner" text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE "consent_requests" (
	"handleHash" text PRIMARY KEY,
	"challenge" text,
	"expiresAt" timestamp with time zone NOT NULL
);
