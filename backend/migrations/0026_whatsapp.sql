CREATE TABLE "whatsapp_alerts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"together" text NOT NULL,
	"delivery" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "whatsapp_busy" (
	"org_id" uuid NOT NULL,
	"wa_user_id" text NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"wa_user_id" text,
	"phone" text,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"wa_user_id" text NOT NULL,
	"phone" text,
	"choice" text DEFAULT 'all' NOT NULL,
	"paused_until" date,
	"last_in_at" timestamp with time zone,
	"chat_id" uuid,
	"flow" jsonb,
	"linked_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid,
	"wa_user_id" text NOT NULL,
	"phone" text,
	"direction" text NOT NULL,
	"external_id" text,
	"message" jsonb,
	"inbound" jsonb,
	"purpose" text,
	"status" text NOT NULL,
	"about" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reply_to" uuid,
	"dedupe_key" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "topic" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "about" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_alerts" ADD CONSTRAINT "whatsapp_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_codes" ADD CONSTRAINT "whatsapp_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_links" ADD CONSTRAINT "whatsapp_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_alerts_notification" ON "whatsapp_alerts" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "whatsapp_alerts_waiting" ON "whatsapp_alerts" USING btree ("org_id","user_id") WHERE "whatsapp_alerts"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_busy_phone" ON "whatsapp_busy" USING btree ("org_id","wa_user_id");--> statement-breakpoint
CREATE INDEX "whatsapp_codes_hash" ON "whatsapp_codes" USING btree ("org_id","code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_codes_open" ON "whatsapp_codes" USING btree ("org_id","user_id") WHERE "whatsapp_codes"."closed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_links_user" ON "whatsapp_links" USING btree ("org_id","user_id") WHERE "whatsapp_links"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_links_phone" ON "whatsapp_links" USING btree ("org_id","wa_user_id") WHERE "whatsapp_links"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "whatsapp_messages_phone" ON "whatsapp_messages" USING btree ("org_id","wa_user_id","created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_messages_to_do" ON "whatsapp_messages" USING btree ("org_id","status") WHERE "whatsapp_messages"."status" in ('waiting', 'sending', 'held', 'received');--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_messages_external" ON "whatsapp_messages" USING btree ("org_id","external_id") WHERE "whatsapp_messages"."external_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_messages_dedupe" ON "whatsapp_messages" USING btree ("user_id","dedupe_key") WHERE "whatsapp_messages"."dedupe_key" is not null;