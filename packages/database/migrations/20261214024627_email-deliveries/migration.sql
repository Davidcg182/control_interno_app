CREATE TYPE "email_kind" AS ENUM('invitation', 'reminder');--> statement-breakpoint
CREATE TYPE "email_status" AS ENUM('pending', 'sent', 'failed', 'expired');--> statement-breakpoint
CREATE TYPE "reminder_notice" AS ENUM('upcoming', 'due_today', 'overdue');--> statement-breakpoint
CREATE TABLE "email_deliveries" (
	"id" uuid PRIMARY KEY,
	"kind" "email_kind" NOT NULL,
	"status" "email_status" NOT NULL,
	"user_id" uuid NOT NULL,
	"reminder_id" uuid,
	"notice" "reminder_notice",
	"due_on" date,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "email_deliveries_notice_unique" UNIQUE("entity_id","reminder_id","notice","due_on"),
	CONSTRAINT "email_deliveries_reminder_fields" CHECK (("kind" = 'reminder') = ("reminder_id" is not null and "notice" is not null and "due_on" is not null)
        and ("kind" = 'reminder' or ("reminder_id" is null and "notice" is null and "due_on" is null)))
);
--> statement-breakpoint
ALTER TABLE "email_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_id_entity_unique" UNIQUE("id","entity_id");--> statement-breakpoint
CREATE INDEX "email_deliveries_user_idx" ON "email_deliveries" ("entity_id","user_id","created_at");--> statement-breakpoint
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_user_fk" FOREIGN KEY ("user_id","entity_id") REFERENCES "users"("id","entity_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_reminder_fk" FOREIGN KEY ("reminder_id","entity_id") REFERENCES "reminders"("id","entity_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "email_deliveries" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);