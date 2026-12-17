CREATE TABLE "folder_designs" (
	"folder_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folder_designs_folder_id_design_id_pk" PRIMARY KEY("folder_id","design_id")
);
--> statement-breakpoint
CREATE TABLE "folder_studio_projects" (
	"folder_id" uuid NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folder_studio_projects_folder_id_studio_project_id_pk" PRIMARY KEY("folder_id","studio_project_id")
);
--> statement-breakpoint
ALTER TABLE "folder_designs" ADD CONSTRAINT "folder_designs_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_designs" ADD CONSTRAINT "folder_designs_design_id_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."designs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_designs" ADD CONSTRAINT "folder_designs_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_studio_projects" ADD CONSTRAINT "folder_studio_projects_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_studio_projects" ADD CONSTRAINT "folder_studio_projects_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_studio_projects" ADD CONSTRAINT "folder_studio_projects_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;