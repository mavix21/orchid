ALTER TABLE "transfers" DROP COLUMN "contractId";--> statement-breakpoint
ALTER TABLE "transfers" DROP COLUMN "attemptBalanceIds";--> statement-breakpoint
ALTER TABLE "wallets" DROP COLUMN "contractId";--> statement-breakpoint
ALTER TABLE "backups" DROP COLUMN "username";--> statement-breakpoint
ALTER TABLE "deposits" DROP COLUMN "ledger";--> statement-breakpoint
ALTER TABLE "deposits" DROP COLUMN "createdAt";--> statement-breakpoint
ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_paid_by_payment", ADD CONSTRAINT "payment_requests_paid_by_payment" CHECK ("status" <> 'paid' or "payment" is not null);--> statement-breakpoint
ALTER TABLE "payment_requests" DROP COLUMN "paidAt";