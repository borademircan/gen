ALTER TABLE "three_pages" ADD COLUMN "share_mode" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "three_pages" ADD COLUMN "share_token" text;--> statement-breakpoint
ALTER TABLE "three_pages" ADD COLUMN "share_password" text;--> statement-breakpoint
ALTER TABLE "three_pages" ADD CONSTRAINT "three_pages_share_token_unique" UNIQUE("share_token");