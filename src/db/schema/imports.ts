import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

/** Where a member import is: being matched, waiting for the job, or finished (docs/specs/member-import.md). */
export const MEMBER_IMPORT_STATUSES = ["draft", "queued", "done", "failed"] as const;
/** What an import file holds: members and households, or payment history (docs/specs/payment-import.md). */
export const IMPORT_KINDS = ["members", "payments"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/**
 * One uploaded member import file: its header and rows as read, the column matching chosen in
 * the wizard, and once run, its counts or the problems that stopped it.
 */
export const memberImport = pgTable(
  "member_import",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    kind: text("kind", { enum: IMPORT_KINDS }).notNull().default("members"),
    fileName: text("file_name").notNull(),
    header: jsonb("header").$type<string[]>().notNull(),
    rows: jsonb("rows").$type<{ line: number; cells: string[] }[]>().notNull(),
    mapping: jsonb("mapping").$type<Record<string, string>>().notNull().default({}),
    status: text("status", { enum: MEMBER_IMPORT_STATUSES }).notNull().default("draft"),
    counts: jsonb("counts").$type<Record<string, number>>(),
    problems: jsonb("problems").$type<{ row: number; field: string; code: string }[]>().notNull().default([]),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    check("member_import_kind", sql`${t.kind} in ('members', 'payments')`),
    check("member_import_status", sql`${t.status} in ('draft', 'queued', 'done', 'failed')`),
    check("member_import_rows", sql`jsonb_typeof(${t.header}) = 'array' and jsonb_typeof(${t.rows}) = 'array'`),
    index("member_import_created_idx").on(t.clubId, t.createdAt),
    foreignKey({ name: "member_import_created_by_fk", columns: [t.clubId, t.createdBy], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);

/** A column matching saved under a name, to reuse on the next file from the same system. */
export const importMapping = pgTable(
  "import_mapping",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    kind: text("kind", { enum: IMPORT_KINDS }).notNull().default("members"),
    name: text("name").notNull(),
    mapping: jsonb("mapping").$type<Record<string, string>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("import_mapping_club_kind_name_unique").on(t.clubId, t.kind, t.name),
    check("import_mapping_kind", sql`${t.kind} in ('members', 'payments')`),
    check("import_mapping_mapping", sql`jsonb_typeof(${t.mapping}) = 'object'`),
    clubPolicy(),
  ],
);
