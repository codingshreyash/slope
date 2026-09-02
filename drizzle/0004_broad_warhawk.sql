CREATE TABLE "subscription_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant" text NOT NULL,
	"normalized_merchant" text NOT NULL,
	"cadence" text NOT NULL,
	"expected_amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"interval_days" integer NOT NULL,
	"next_expected_date" date,
	"first_charge" date NOT NULL,
	"last_charge" date NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"previous_amount" bigint,
	"price_changed_at" date,
	"category_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription_charges" ADD CONSTRAINT "subscription_charges_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_charges" ADD CONSTRAINT "subscription_charges_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_charges_unique" ON "subscription_charges" USING btree ("subscription_id","transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_normalized_merchant_key" ON "subscriptions" USING btree ("normalized_merchant");