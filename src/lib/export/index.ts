// The full data export (P0-16, docs/specs/data-export.md): one zip with a CSV and a JSON file
// per table, holding only the club the transaction belongs to. Secret settings and the sign-in
// tables (tokens, keys) are never exported. Server code only.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, getTableColumns, getTableName, type Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import messages from "../../../messages/en-US.json" with { type: "json" };
import * as schema from "../../db/schema/index.ts";
import type { ClubTransaction } from "../../db/index.ts";
import { listJobs, type JobSummary } from "../jobs/index.ts";
import { readSetting } from "../settings/index.ts";
import { zip } from "./zip.ts";

export const EXPORT_JOB = "export.create";

/** Exported tables, in the order of the zip. A unit test checks every table is here or excluded. */
export const EXPORT_TABLES: readonly PgTable[] = [
  schema.club,
  schema.person,
  schema.position,
  schema.positionTerm,
  schema.role,
  schema.rolePermission,
  schema.roleGrant,
  schema.membershipType,
  schema.householdRule,
  schema.household,
  schema.householdMember,
  schema.membershipTerm,
  schema.renewalNotice,
  schema.renewalLink,
  schema.memberRecord,
  schema.licenseFlag,
  schema.rosterPreference,
  schema.memberChange,
  schema.memberImport,
  schema.importMapping,
  schema.applicationField,
  schema.youthConsent,
  schema.application,
  schema.applicationEvent,
  schema.applicationHouseholdMember,
  schema.setting,
  schema.auditEntry,
  schema.payment,
  schema.refund,
  schema.payout,
  schema.paymentEvent,
  schema.manualPayment,
  schema.refundRequest,
  schema.paymentNoticeChoice,
  schema.paymentNotice,
];

/** Left out: fcc_license, public FCC data shared by every club and not the club's own. Sign-in tables: they hold session tokens, OAuth tokens, passwords and keys, or wrong-code attempts that expire in 15 minutes. */
export const EXCLUDED_TABLES = ["user", "session", "account", "verification", "passkey", "two_factor", "wrong_code", "fcc_license"] as const;

// club_id is the same on every row; is_secret is always false once secrets are left out; the
// token_hash of a renewal link or consent request is left out so the file holds nothing that finds a link.
const SKIPPED_COLUMNS = new Set(["club_id", "is_secret", "token_hash"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers: Record<string, string> = messages.dataExport.columns;

/** The columns a table is exported with, in schema order. */
export function exportColumns(table: PgTable): Column[] {
  return Object.values(getTableColumns(table)).filter((column) => !SKIPPED_COLUMNS.has(column.name));
}

function jsonValue(value: unknown): unknown {
  return value instanceof Date ? value.toISOString() : value;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
  // A leading =, +, -, @, tab or CR would make a spreadsheet run the cell as a formula.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180 CSV with a UTF-8 byte order mark, so a spreadsheet opens it as UTF-8. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return "\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",") + "\r\n").join("");
}

async function tableRows(tx: ClubTransaction, clubId: string, table: PgTable): Promise<Record<string, unknown>[]> {
  const columns = getTableColumns(table);
  const club = "clubId" in columns ? columns.clubId! : columns.id!;
  const where = table === schema.setting ? and(eq(club, clubId), eq(schema.setting.isSecret, false)) : eq(club, clubId);
  return tx.select().from(table).where(where).orderBy(asc(exportColumns(table)[0]!));
}

/** The zip of the club's data. Run it inside the club's withClub transaction. */
export async function buildExport(tx: ClubTransaction, clubId: string, at = new Date()): Promise<Buffer> {
  const entries = [];
  for (const table of EXPORT_TABLES) {
    const name = getTableName(table);
    const columns = Object.entries(getTableColumns(table)).filter(([, column]) => !SKIPPED_COLUMNS.has(column.name));
    const rows = await tableRows(tx, clubId, table);
    const header = columns.map(([, column]) => headers[column.name] ?? column.name);
    const csv = toCsv(header, rows.map((row) => columns.map(([key]) => row[key])));
    const json = rows.map((row) => Object.fromEntries(columns.map(([key, column]) => [column.name, jsonValue(row[key])])));
    entries.push({ name: `${name}.csv`, data: Buffer.from(csv, "utf8") });
    entries.push({ name: `${name}.json`, data: Buffer.from(JSON.stringify(json, null, 2) + "\n", "utf8") });
  }
  return zip(entries, at);
}

async function exportsDir(tx: ClubTransaction, clubId: string): Promise<string> {
  return join(await readSetting(tx, clubId, "uploads.path"), clubId, "exports");
}

const fileName = (jobId: string) => `myarc-export-${jobId}.zip`;

/** Writes the club's export for a job in its folder on the uploads volume and removes older ones. Returns the path. */
export async function writeExport(tx: ClubTransaction, clubId: string, jobId: string): Promise<string> {
  if (!UUID.test(jobId)) throw new TypeError("An export needs a job ID that is a UUID");
  const dir = await exportsDir(tx, clubId);
  await mkdir(dir, { recursive: true });
  const path = join(dir, fileName(jobId));
  await writeFile(`${path}.partial`, await buildExport(tx, clubId));
  await rename(`${path}.partial`, path);
  for (const name of await readdir(dir)) if (name !== fileName(jobId)) await rm(join(dir, name), { force: true });
  return path;
}

/** The zip a job wrote, or null when it is gone or the ID isn't a UUID. */
export async function readExport(tx: ClubTransaction, clubId: string, jobId: string): Promise<Buffer | null> {
  if (!UUID.test(jobId)) return null;
  try {
    return await readFile(join(await exportsDir(tx, clubId), fileName(jobId)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** The club's newest export job, whatever its state, for the export page and the download. */
export async function latestExportJob(clubId: string): Promise<JobSummary | undefined> {
  return (await listJobs(clubId)).find((job) => job.name === EXPORT_JOB);
}
