CREATE TYPE "public"."approval_status" AS ENUM('CREATED', 'PENDING', 'EXECUTING', 'SUCCEEDED', 'FAILED', 'UNKNOWN', 'REJECTED', 'EXPIRED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "approvals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint,
	"webhook_event_id" bigint,
	"action" text NOT NULL,
	"arguments" jsonb NOT NULL,
	"token_hash" text,
	"status" "approval_status" DEFAULT 'CREATED' NOT NULL,
	"expires_at" timestamp with time zone,
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL,
	"slack_message_ts" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_event_id" bigint,
	"result_url" text,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "approvals_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "approvals_webhook_event_id_action_unique" UNIQUE("webhook_event_id","action")
);
--> statement-breakpoint
CREATE TABLE "identity_directories" (
	"source" "webhook_provider" PRIMARY KEY NOT NULL,
	"identities" jsonb NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_webhook_event_id_webhook_events_id_fk" FOREIGN KEY ("webhook_event_id") REFERENCES "public"."webhook_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decision_event_id_webhook_events_id_fk" FOREIGN KEY ("decision_event_id") REFERENCES "public"."webhook_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_run_id_index" ON "approvals" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "approvals_unfinished_index" ON "approvals" USING btree ("status","id") WHERE "approvals"."status" in ('CREATED', 'PENDING');