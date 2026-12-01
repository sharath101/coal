ALTER TABLE "document_types" ADD COLUMN "required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "prepared_by" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "seed_key" text;--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
-- What a step asks for stays as it was: every document made from a form, except the budget annex.
UPDATE "document_types" SET "required" = true WHERE "kind" = 'template' AND "sensitivity" = 'normal';--> statement-breakpoint
-- The rows COAL started with are marked, so a deploy never overwrites one or puts one back.
UPDATE "document_types" SET "seed_key" = "code" WHERE "code" IN ('PID', 'MRS', 'REG_PLAN', 'PROJECT_PLANNING', 'APPROVAL_FORM', 'ACTION_PLAN', 'BUDGET_ANNEX', 'DOC', 'STEP_SIGNOFF');--> statement-breakpoint
-- Who signs a document is read from its kind when a version is submitted; a submitted version's rows are its signature requests.
ALTER TABLE "documents" DROP COLUMN "signature_plan";--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_org_seed" UNIQUE("org_id","seed_key");