CREATE TABLE "generation_waits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generation_id" uuid NOT NULL,
	"source_generation_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"output_index" integer DEFAULT 0 NOT NULL,
	"filled_asset_id" uuid,
	"fail_message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generation_waits" ADD CONSTRAINT "generation_waits_generation_id_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."generations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_waits" ADD CONSTRAINT "generation_waits_source_generation_id_generations_id_fk" FOREIGN KEY ("source_generation_id") REFERENCES "public"."generations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_waits" ADD CONSTRAINT "generation_waits_filled_asset_id_assets_id_fk" FOREIGN KEY ("filled_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generation_waits_source_idx" ON "generation_waits" USING btree ("source_generation_id");--> statement-breakpoint
CREATE INDEX "generation_waits_generation_idx" ON "generation_waits" USING btree ("generation_id");