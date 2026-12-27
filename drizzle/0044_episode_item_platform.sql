ALTER TABLE "episode_items" ADD COLUMN "platform" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "episode_items" DROP CONSTRAINT "episode_items_episode_id_kind_item_id_pk";--> statement-breakpoint
ALTER TABLE "episode_items" ADD CONSTRAINT "episode_items_episode_id_kind_item_id_platform_pk" PRIMARY KEY("episode_id","kind","item_id","platform");
