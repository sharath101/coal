CREATE TABLE "run_routes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"process_version_id" uuid NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_routes" ADD CONSTRAINT "run_routes_run_id_process_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."process_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_routes" ADD CONSTRAINT "run_routes_process_version_id_process_versions_id_fk" FOREIGN KEY ("process_version_id") REFERENCES "public"."process_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_routes_run" ON "run_routes" USING btree ("run_id");--> statement-breakpoint
-- What a run ran before is never changed (docs/data-model.md#conventions): a run that takes a
-- change to its route gets a new row, and the rows before it stay.
CREATE TRIGGER run_routes_insert_only
  BEFORE UPDATE OR DELETE ON run_routes
  FOR EACH ROW EXECUTE FUNCTION coal_refuse_change();
--> statement-breakpoint
CREATE TRIGGER run_routes_no_truncate
  BEFORE TRUNCATE ON run_routes
  FOR EACH STATEMENT EXECUTE FUNCTION coal_refuse_change();
