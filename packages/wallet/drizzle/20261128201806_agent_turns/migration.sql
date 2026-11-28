CREATE TABLE "agent_turns" (
	"address" text PRIMARY KEY,
	"day" date NOT NULL,
	"turns" integer NOT NULL,
	CONSTRAINT "agent_turns_positive" CHECK ("turns" > 0)
);
