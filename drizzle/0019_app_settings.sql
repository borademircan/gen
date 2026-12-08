CREATE TABLE "app_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"setup_completed_at" timestamp with time zone,
	"setup_step" text,
	"setup_code_hash" text,
	"setup_code_expires_at" timestamp with time zone,
	"setup_code_attempts" integer DEFAULT 0 NOT NULL,
	"mail_from" text,
	"checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Installs that already have an account were set up by hand: they never enter setup mode.
INSERT INTO "app_settings" ("id", "setup_completed_at") SELECT 1, now() WHERE EXISTS (SELECT 1 FROM "users");
