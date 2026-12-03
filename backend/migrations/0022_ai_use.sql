CREATE TABLE "ai_extra_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"period" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"granted_usd" numeric(12, 2),
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_limits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"role_key" text,
	"period" text NOT NULL,
	"amount_usd" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_limits_org_role_period" UNIQUE NULLS NOT DISTINCT("org_id","role_key","period")
);
--> statement-breakpoint
CREATE TABLE "ai_use_days" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	CONSTRAINT "ai_use_days_org_id_user_id_day_pk" PRIMARY KEY("org_id","user_id","day")
);
--> statement-breakpoint
ALTER TABLE "ai_extra_requests" ADD CONSTRAINT "ai_extra_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_extra_requests" ADD CONSTRAINT "ai_extra_requests_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_extra_requests_one_pending" ON "ai_extra_requests" USING btree ("org_id","user_id") WHERE "ai_extra_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ai_extra_requests_user" ON "ai_extra_requests" USING btree ("org_id","user_id","decided_at");--> statement-breakpoint
CREATE INDEX "ai_use_days_org_day" ON "ai_use_days" USING btree ("org_id","day");--> statement-breakpoint
-- What was used before the limits came in counts towards them: each person's cost, by Indian day.
INSERT INTO "ai_use_days" ("org_id", "user_id", "day", "cost_usd")
SELECT "org_id", "user_id", ("created_at" AT TIME ZONE 'Asia/Kolkata')::date, sum("cost_usd")
FROM "ai_requests"
GROUP BY 1, 2, 3;
