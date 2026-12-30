ALTER TABLE "import_mapping" DROP CONSTRAINT "import_mapping_club_name_unique";--> statement-breakpoint
ALTER TABLE "import_mapping" ADD COLUMN "kind" text DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_import" ADD COLUMN "kind" text DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_mapping" ADD CONSTRAINT "import_mapping_club_kind_name_unique" UNIQUE("club_id","kind","name");--> statement-breakpoint
ALTER TABLE "import_mapping" ADD CONSTRAINT "import_mapping_kind" CHECK ("import_mapping"."kind" in ('members', 'payments'));--> statement-breakpoint
ALTER TABLE "member_import" ADD CONSTRAINT "member_import_kind" CHECK ("member_import"."kind" in ('members', 'payments'));