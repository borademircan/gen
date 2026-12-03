ALTER TABLE "characters" ADD COLUMN "lora_url" text;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "lora_storage_key" text;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "trigger_word" text;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "lora_trained_at" timestamp with time zone;