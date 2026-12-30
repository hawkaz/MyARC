CREATE TABLE "application_household_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"household_rule_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"call_sign" text,
	"license_class" text,
	"license_expires_on" date,
	"license_lookup" text,
	"person_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_household_member_license_lookup" CHECK ("application_household_member"."license_lookup" is null or "application_household_member"."license_lookup" in ('found', 'not_found'))
);
--> statement-breakpoint
ALTER TABLE "application_household_member" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "application_household_member" ADD CONSTRAINT "application_household_member_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_household_member" ADD CONSTRAINT "application_household_member_application_fk" FOREIGN KEY ("club_id","application_id") REFERENCES "public"."application"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_household_member" ADD CONSTRAINT "application_household_member_rule_fk" FOREIGN KEY ("club_id","household_rule_id") REFERENCES "public"."household_rule"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_household_member" ADD CONSTRAINT "application_household_member_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_household_member_application_idx" ON "application_household_member" USING btree ("club_id","application_id","position");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "application_household_member" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);