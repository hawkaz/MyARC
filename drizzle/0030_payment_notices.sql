CREATE TABLE "payment_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"payment_id" uuid,
	"summary_date" date,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_notice_once" UNIQUE NULLS NOT DISTINCT("club_id","person_id","payment_id","summary_date"),
	CONSTRAINT "payment_notice_one_kind" CHECK (("payment_notice"."payment_id" is null) <> ("payment_notice"."summary_date" is null))
);
--> statement-breakpoint
ALTER TABLE "payment_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_notice_choice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_notice_choice_person_unique" UNIQUE("club_id","person_id"),
	CONSTRAINT "payment_notice_choice_mode" CHECK ("payment_notice_choice"."mode" in ('each', 'daily'))
);
--> statement-breakpoint
ALTER TABLE "payment_notice_choice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_notice" ADD CONSTRAINT "payment_notice_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notice" ADD CONSTRAINT "payment_notice_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notice" ADD CONSTRAINT "payment_notice_payment_fk" FOREIGN KEY ("club_id","payment_id") REFERENCES "public"."payment"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notice_choice" ADD CONSTRAINT "payment_notice_choice_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_notice_choice" ADD CONSTRAINT "payment_notice_choice_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "payment_notice" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "payment_notice_choice" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);