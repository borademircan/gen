DROP INDEX "social_posts_episode_platform_idx";--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "variant" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "trial" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "social_posts_episode_platform_variant_idx" ON "social_posts" USING btree ("episode_id","platform","variant");