CREATE TABLE "agent_spend" (
	"day" date PRIMARY KEY,
	"reservedMicrodollars" integer NOT NULL,
	CONSTRAINT "agent_spend_not_negative" CHECK ("reservedMicrodollars" >= 0)
);
