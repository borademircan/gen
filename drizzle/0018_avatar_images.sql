CREATE TABLE "avatar_images" (
	"avatar_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "avatar_images_avatar_id_asset_id_pk" PRIMARY KEY("avatar_id","asset_id")
);
--> statement-breakpoint
ALTER TABLE "avatar_images" ADD CONSTRAINT "avatar_images_avatar_id_avatars_id_fk" FOREIGN KEY ("avatar_id") REFERENCES "public"."avatars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avatar_images" ADD CONSTRAINT "avatar_images_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Existing avatars: their portrait becomes their first (default) image.
INSERT INTO "avatar_images" ("avatar_id", "asset_id", "sort_order") SELECT "id", "portrait_asset_id", 0 FROM "avatars" ON CONFLICT DO NOTHING;
