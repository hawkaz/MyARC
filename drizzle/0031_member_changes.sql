CREATE TABLE "member_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"requested_by_person_id" uuid NOT NULL,
	"field" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by_person_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_change_field" CHECK ("member_change"."field" in ('name', 'phone', 'address', 'callSign')),
	CONSTRAINT "member_change_status" CHECK ("member_change"."status" in ('pending', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "member_change_decision" CHECK (("member_change"."status" in ('approved', 'rejected')) = ("member_change"."decided_by_person_id" is not null) and ("member_change"."decided_by_person_id" is null) = ("member_change"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "member_change" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_change" ADD CONSTRAINT "member_change_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_change" ADD CONSTRAINT "member_change_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_change" ADD CONSTRAINT "member_change_requester_fk" FOREIGN KEY ("club_id","requested_by_person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_change" ADD CONSTRAINT "member_change_decider_fk" FOREIGN KEY ("club_id","decided_by_person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "member_change_one_pending" ON "member_change" USING btree ("club_id","person_id","field") WHERE "member_change"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "member_change_person_id_idx" ON "member_change" USING btree ("person_id");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "member_change" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);