CREATE TABLE "renewal_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_term_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_on" date NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "renewal_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "renewal_link" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "renewal_link" ADD CONSTRAINT "renewal_link_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renewal_link" ADD CONSTRAINT "renewal_link_term_fk" FOREIGN KEY ("club_id","membership_term_id") REFERENCES "public"."membership_term"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "renewal_link_term_idx" ON "renewal_link" USING btree ("club_id","membership_term_id");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "renewal_link" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);