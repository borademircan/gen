CREATE TABLE "episode_items" (
	"episode_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"role" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_items_episode_id_kind_item_id_pk" PRIMARY KEY("episode_id","kind","item_id")
);
--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "captions" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "episode_items" ADD CONSTRAINT "episode_items_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "episode_items_item_idx" ON "episode_items" USING btree ("kind","item_id");