ALTER TABLE "assets" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "avatars" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "three_pages" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "web_pages" ADD COLUMN "private_to" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avatars" ADD CONSTRAINT "avatars_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "three_pages" ADD CONSTRAINT "three_pages_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_pages" ADD CONSTRAINT "web_pages_private_to_users_id_fk" FOREIGN KEY ("private_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;