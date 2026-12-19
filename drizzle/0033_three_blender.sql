ALTER TABLE "three_pages" ADD COLUMN "engine" text DEFAULT 'three' NOT NULL;--> statement-breakpoint
ALTER TABLE "three_pages" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "three_pages" ADD COLUMN "render_key" text;