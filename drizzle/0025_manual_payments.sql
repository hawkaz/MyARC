CREATE TABLE "manual_payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"payer_name" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"recorded_by_person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_payment_payment_unique" UNIQUE("club_id","payment_id"),
	CONSTRAINT "manual_payment_payer_name" CHECK (char_length("manual_payment"."payer_name") between 1 and 200),
	CONSTRAINT "manual_payment_reference" CHECK (char_length("manual_payment"."reference") <= 100)
);
--> statement-breakpoint
ALTER TABLE "manual_payment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "manual_payment" ADD CONSTRAINT "manual_payment_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment" ADD CONSTRAINT "manual_payment_payment_fk" FOREIGN KEY ("club_id","payment_id") REFERENCES "public"."payment"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_payment" ADD CONSTRAINT "manual_payment_recorded_by_fk" FOREIGN KEY ("club_id","recorded_by_person_id") REFERENCES "public"."person"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "manual_payment" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
-- manual_payment is append-only like the other payment tables (ADR 0008); a mistake is refunded, never edited.
CREATE TRIGGER "manual_payment_no_change" BEFORE UPDATE OR DELETE ON "manual_payment" FOR EACH ROW EXECUTE FUNCTION "payments_append_only"();--> statement-breakpoint
CREATE TRIGGER "manual_payment_no_truncate" BEFORE TRUNCATE ON "manual_payment" FOR EACH STATEMENT EXECUTE FUNCTION "payments_append_only"();
