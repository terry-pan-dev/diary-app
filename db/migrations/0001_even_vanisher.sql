CREATE TABLE "email_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload_ct" "bytea",
	"payload_nonce" "bytea",
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"token" uuid,
	"available_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "email_outbox_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "email_outbox_state" CHECK ("email_outbox"."state" in ('pending', 'sending', 'sent', 'failed', 'expired'))
);
--> statement-breakpoint
CREATE INDEX "email_outbox_pending" ON "email_outbox" USING btree ("state","available_at");