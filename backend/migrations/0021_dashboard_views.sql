CREATE TABLE "dashboard_view_roles" (
	"org_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"view_id" uuid NOT NULL,
	CONSTRAINT "dashboard_view_roles_org_id_role_key_pk" PRIMARY KEY("org_id","role_key")
);
--> statement-breakpoint
CREATE TABLE "dashboard_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"cards" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"seed_key" text,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_views_org_seed" UNIQUE("org_id","seed_key")
);
--> statement-breakpoint
ALTER TABLE "dashboard_view_roles" ADD CONSTRAINT "dashboard_view_roles_view_id_dashboard_views_id_fk" FOREIGN KEY ("view_id") REFERENCES "public"."dashboard_views"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_views_one_default" ON "dashboard_views" USING btree ("org_id") WHERE "dashboard_views"."is_default";