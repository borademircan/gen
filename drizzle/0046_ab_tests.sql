CREATE TABLE "ab_pairs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"test_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"episode_a" uuid,
	"episode_b" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ab_results" (
	"pair_id" uuid NOT NULL,
	"side" text NOT NULL,
	"post_id" uuid,
	"remote_id" text,
	"url" text,
	"posted_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"metrics" jsonb,
	"manual" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"taken_at" timestamp with time zone,
	"age_hours" real,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ab_results_pair_id_side_pk" PRIMARY KEY("pair_id","side")
);
--> statement-breakpoint
CREATE TABLE "ab_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"question" text DEFAULT '' NOT NULL,
	"platform" text NOT NULL,
	"kind" text NOT NULL,
	"a_label" text NOT NULL,
	"b_label" text NOT NULL,
	"metric" text NOT NULL,
	"better" text NOT NULL,
	"read_after_hours" integer NOT NULL,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ab_pairs" ADD CONSTRAINT "ab_pairs_test_id_ab_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."ab_tests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ab_pairs" ADD CONSTRAINT "ab_pairs_episode_a_episodes_id_fk" FOREIGN KEY ("episode_a") REFERENCES "public"."episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ab_pairs" ADD CONSTRAINT "ab_pairs_episode_b_episodes_id_fk" FOREIGN KEY ("episode_b") REFERENCES "public"."episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ab_results" ADD CONSTRAINT "ab_results_pair_id_ab_pairs_id_fk" FOREIGN KEY ("pair_id") REFERENCES "public"."ab_pairs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ab_results" ADD CONSTRAINT "ab_results_post_id_social_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."social_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ab_tests" ADD CONSTRAINT "ab_tests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ab_pairs_test_position_idx" ON "ab_pairs" USING btree ("test_id","position");--> statement-breakpoint
CREATE INDEX "ab_pairs_a_idx" ON "ab_pairs" USING btree ("episode_a");--> statement-breakpoint
CREATE INDEX "ab_pairs_b_idx" ON "ab_pairs" USING btree ("episode_b");--> statement-breakpoint
CREATE INDEX "ab_results_next_idx" ON "ab_results" USING btree ("next_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ab_tests_user_number_idx" ON "ab_tests" USING btree ("user_id","number");