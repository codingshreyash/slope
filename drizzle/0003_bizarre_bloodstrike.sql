CREATE TABLE "benchmark_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"date" date NOT NULL,
	"close" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investment_cash_flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"provider_transaction_id" text NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"flow_type" text NOT NULL,
	"provider_type" text,
	"provider_subtype" text,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "investment_cash_flows" ADD CONSTRAINT "investment_cash_flows_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_prices_symbol_date_key" ON "benchmark_prices" USING btree ("symbol","date");--> statement-breakpoint
CREATE INDEX "benchmark_prices_date_idx" ON "benchmark_prices" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "investment_cash_flows_provider_id_key" ON "investment_cash_flows" USING btree ("provider_transaction_id");--> statement-breakpoint
CREATE INDEX "investment_cash_flows_account_date_idx" ON "investment_cash_flows" USING btree ("account_id","date");