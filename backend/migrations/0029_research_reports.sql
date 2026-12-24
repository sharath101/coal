CREATE TABLE "research_papers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"rank" integer,
	"place" integer NOT NULL,
	"title" text NOT NULL,
	"lead" text NOT NULL,
	"authors" text DEFAULT '' NOT NULL,
	"journal" text DEFAULT '' NOT NULL,
	"year" integer,
	"url" text NOT NULL,
	"study" text,
	"size" integer,
	"cited_by" integer DEFAULT 0 NOT NULL,
	"side" text,
	"says" text DEFAULT '' NOT NULL,
	"counted" boolean DEFAULT false NOT NULL,
	"read_in_full" boolean DEFAULT false NOT NULL,
	"notes" jsonb,
	"abstract" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_papers_run_place" UNIQUE("run_id","place")
);
--> statement-breakpoint
ALTER TABLE "research_runs" ALTER COLUMN "terms" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "research_runs" ALTER COLUMN "source_ids" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "research_id" uuid;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "understood" jsonb;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "progress" jsonb;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "report" jsonb;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "counts" jsonb;--> statement-breakpoint
ALTER TABLE "research_papers" ADD CONSTRAINT "research_papers_run_id_research_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_research_id_research_runs_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."research_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_runs_chat" ON "research_runs" USING btree ("chat_id");--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_run_research" UNIQUE("run_id","research_id");