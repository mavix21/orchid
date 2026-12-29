CREATE TABLE "price_history" (
	"product" text PRIMARY KEY,
	"closes" double precision[] NOT NULL,
	"refreshAt" bigint NOT NULL
);
