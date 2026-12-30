CREATE TABLE "license_flag" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"call_sign" text NOT NULL,
	"kind" text NOT NULL,
	"previous_class" text,
	"new_class" text,
	"flagged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp with time zone,
	"cleared_at" timestamp with time zone,
	"cleared_by" text,
	CONSTRAINT "license_flag_kind" CHECK ("license_flag"."kind" in ('expired', 'cancelled', 'classChanged')),
	CONSTRAINT "license_flag_classes" CHECK (("license_flag"."kind" = 'classChanged' and "license_flag"."previous_class" is not null and "license_flag"."new_class" is not null) or ("license_flag"."kind" <> 'classChanged' and "license_flag"."previous_class" is null and "license_flag"."new_class" is null)),
	CONSTRAINT "license_flag_cleared" CHECK ("license_flag"."cleared_by" is null or "license_flag"."cleared_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "license_flag" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_record" ADD COLUMN "license_state" text;--> statement-breakpoint
ALTER TABLE "license_flag" ADD CONSTRAINT "license_flag_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_flag" ADD CONSTRAINT "license_flag_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "license_flag_person" ON "license_flag" USING btree ("club_id","person_id");--> statement-breakpoint
ALTER TABLE "member_record" ADD CONSTRAINT "member_record_license_state" CHECK ("member_record"."license_state" in ('active', 'expired', 'cancelled'));--> statement-breakpoint
CREATE POLICY "club_isolation" ON "license_flag" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);