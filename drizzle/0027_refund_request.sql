CREATE TABLE "refund_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"provider_refund_id" text NOT NULL,
	"requested_by_person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_request_key_unique" UNIQUE("club_id","key"),
	CONSTRAINT "refund_request_amount" CHECK ("refund_request"."amount_cents" > 0),
	CONSTRAINT "refund_request_method" CHECK ("refund_request"."method" in ('processor', 'zelle', 'cash', 'check')),
	CONSTRAINT "refund_request_reference" CHECK (char_length("refund_request"."reference") <= 100)
);
--> statement-breakpoint
ALTER TABLE "refund_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_payment_fk" FOREIGN KEY ("club_id","payment_id") REFERENCES "public"."payment"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_requested_by_fk" FOREIGN KEY ("club_id","requested_by_person_id") REFERENCES "public"."person"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refund_request_payment_id_idx" ON "refund_request" USING btree ("payment_id");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "refund_request" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
-- refund_request is append-only like the other payment tables (ADR 0008).
CREATE TRIGGER "refund_request_no_change" BEFORE UPDATE OR DELETE ON "refund_request" FOR EACH ROW EXECUTE FUNCTION "payments_append_only"();--> statement-breakpoint
CREATE TRIGGER "refund_request_no_truncate" BEFORE TRUNCATE ON "refund_request" FOR EACH STATEMENT EXECUTE FUNCTION "payments_append_only"();
