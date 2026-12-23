CREATE TABLE "design_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"sizes" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"solid" jsonb NOT NULL,
	"dimensions" jsonb NOT NULL,
	"facts" jsonb,
	"view_file_id" uuid,
	"step_file_id" uuid,
	"built" jsonb,
	"via_ai" boolean NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_proposals_number" UNIQUE("design_id","number")
);
--> statement-breakpoint
CREATE TABLE "design_version_files" (
	"version_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "design_version_files_version_id_file_id_pk" PRIMARY KEY("version_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "design_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"note" text NOT NULL,
	"proposal" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_versions_no" UNIQUE("design_id","version_no")
);
--> statement-breakpoint
CREATE TABLE "designs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"brief" jsonb NOT NULL,
	"found" jsonb NOT NULL,
	"put_away" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "design_proposals" ADD CONSTRAINT "design_proposals_design_id_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."designs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_proposals" ADD CONSTRAINT "design_proposals_view_file_id_files_id_fk" FOREIGN KEY ("view_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_proposals" ADD CONSTRAINT "design_proposals_step_file_id_files_id_fk" FOREIGN KEY ("step_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_proposals" ADD CONSTRAINT "design_proposals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_version_files" ADD CONSTRAINT "design_version_files_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."design_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_version_files" ADD CONSTRAINT "design_version_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_design_id_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."designs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_version_files_file" ON "design_version_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "designs_project" ON "designs" USING btree ("org_id","project_id");--> statement-breakpoint
-- A saved version of a design is never changed or removed (docs/solidworks.md#design-files-a-light-pdm).
-- Uses the guard function from 0001.
CREATE TRIGGER design_versions_insert_only
  BEFORE UPDATE OR DELETE ON design_versions
  FOR EACH ROW EXECUTE FUNCTION coal_refuse_change();
--> statement-breakpoint
CREATE TRIGGER design_versions_no_truncate
  BEFORE TRUNCATE ON design_versions
  FOR EACH STATEMENT EXECUTE FUNCTION coal_refuse_change();
--> statement-breakpoint
CREATE TRIGGER design_version_files_insert_only
  BEFORE UPDATE OR DELETE ON design_version_files
  FOR EACH ROW EXECUTE FUNCTION coal_refuse_change();
--> statement-breakpoint
CREATE TRIGGER design_version_files_no_truncate
  BEFORE TRUNCATE ON design_version_files
  FOR EACH STATEMENT EXECUTE FUNCTION coal_refuse_change();
