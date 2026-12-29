CREATE TYPE "public"."webhook_provider" AS ENUM('slack', 'github', 'jira');--> statement-breakpoint
CREATE TYPE "public"."webhook_status" AS ENUM('RECEIVED', 'QUEUED', 'PROCESSED', 'FAILED');--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "webhook_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"provider" "webhook_provider" NOT NULL,
	"delivery_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" json NOT NULL,
	"status" "webhook_status" DEFAULT 'RECEIVED' NOT NULL,
	"failure_reason" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "webhook_events_provider_delivery_id_unique" UNIQUE("provider","delivery_id")
);
--> statement-breakpoint
CREATE INDEX "webhook_events_unfinished_index" ON "webhook_events" USING btree ("status","id") WHERE "webhook_events"."status" in ('RECEIVED', 'QUEUED');