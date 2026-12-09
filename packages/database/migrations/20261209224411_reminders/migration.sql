CREATE TYPE "reminder_subject_type" AS ENUM('audit');--> statement-breakpoint
CREATE TABLE "reminders" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"subject_type" "reminder_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"subject_label" text NOT NULL,
	"due_on" date NOT NULL,
	"early_notice_days" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "reminders_user_subject_unique" UNIQUE("entity_id","user_id","subject_type","subject_id"),
	CONSTRAINT "reminders_subject_label_length" CHECK (char_length("subject_label") between 1 and 200),
	CONSTRAINT "reminders_early_notice_days" CHECK ("early_notice_days" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "reminders_user_due_on_idx" ON "reminders" ("entity_id","user_id","due_on");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_user_fk" FOREIGN KEY ("user_id","entity_id") REFERENCES "users"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "reminders" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);