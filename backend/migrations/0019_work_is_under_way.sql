-- Work is under way from the moment someone has it (P138): a step is in progress as soon as it
-- opens, and a task has no "not started". The steps still waiting for someone to press Start,
-- and the tasks someone did start, take the one state left.
UPDATE "run_steps" SET "status" = 'in_progress', "updated_at" = now() WHERE "status" = 'ready';--> statement-breakpoint
UPDATE "tasks" SET "status" = 'open', "updated_at" = now() WHERE "status" = 'in_progress';
