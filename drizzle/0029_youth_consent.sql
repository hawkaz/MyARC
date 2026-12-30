CREATE TABLE "youth_consent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"date_of_birth" date NOT NULL,
	"guardian_name" text NOT NULL,
	"guardian_email" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consented_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "youth_consent_club_id_id_unique" UNIQUE("club_id","id"),
	CONSTRAINT "youth_consent_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "youth_consent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "youth_consent_id" uuid;--> statement-breakpoint
ALTER TABLE "youth_consent" ADD CONSTRAINT "youth_consent_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "youth_consent_expires_idx" ON "youth_consent" USING btree ("club_id","expires_at");--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_youth_consent_fk" FOREIGN KEY ("club_id","youth_consent_id") REFERENCES "public"."youth_consent"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_youth_consent_unique" UNIQUE("youth_consent_id");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "youth_consent" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);