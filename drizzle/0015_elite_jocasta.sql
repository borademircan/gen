ALTER TABLE "spend_ledger" DROP CONSTRAINT "spend_ledger_generation_id_generations_id_fk";
--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_generation_id_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."generations"("id") ON DELETE set null ON UPDATE no action;