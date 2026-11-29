ALTER TABLE "transactions" ADD COLUMN "classification_candidates" jsonb;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "triage_skipped_at" timestamp with time zone;