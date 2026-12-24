CREATE TABLE "social_days" (
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"account" text NOT NULL,
	"day" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_days_user_id_platform_account_day_pk" PRIMARY KEY("user_id","platform","account","day")
);
--> statement-breakpoint
CREATE TABLE "social_post_stats" (
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"account" text NOT NULL,
	"remote_id" text NOT NULL,
	"url" text,
	"title" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT '' NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"metrics" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_post_stats_user_id_platform_account_remote_id_pk" PRIMARY KEY("user_id","platform","account","remote_id")
);
--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "stats_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "stats_error" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "stats_next_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "social_days" ADD CONSTRAINT "social_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_post_stats" ADD CONSTRAINT "social_post_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;