ALTER TABLE "process_versions" ADD COLUMN "made_by" uuid;--> statement-breakpoint
-- A route version never changes once it is there (docs/data-model.md#conventions): a version made
-- on the route page has no file to be checked against, so the database refuses the change itself.
CREATE TRIGGER process_versions_insert_only
  BEFORE UPDATE OR DELETE ON process_versions
  FOR EACH ROW EXECUTE FUNCTION coal_refuse_change();
--> statement-breakpoint
CREATE TRIGGER process_versions_no_truncate
  BEFORE TRUNCATE ON process_versions
  FOR EACH STATEMENT EXECUTE FUNCTION coal_refuse_change();
