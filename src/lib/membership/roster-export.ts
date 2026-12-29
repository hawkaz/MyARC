// The roster export (P1-19, docs/specs/roster-export.md). Built only from rosterFor, the function the
// roster screen uses, so a file never holds a field or value the viewer couldn't see there.
import { readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ClubTransaction } from "../../db/index.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { recordAudit } from "../audit/index.ts";
import { findJob, type JobSummary, type RetryPolicy } from "../jobs/index.ts";
import { toCsv } from "../export/index.ts";
import { readSetting } from "../settings/index.ts";
import type { RosterField, RosterLevel } from "../settings/club-values.ts";
import { currentClub } from "./households.ts";
import { clubDate } from "./rules.ts";
import { rosterFor, rosterViewerLevel, type Roster, type RosterFilter } from "./roster.ts";

export const headers: Record<RosterField, string> = messages.roster.fields;
const classes: Record<string, string> = messages.members.classes;

/** The roster as the viewer sees it, with license classes by name, and the export audited for a signed-in viewer. */
export async function exportedRoster(tx: ClubTransaction, viewerPersonId: string | null, filter: RosterFilter, format: "csv" | "pdf"): Promise<Roster> {
  const roster = await rosterFor(tx, viewerPersonId, filter);
  if (viewerPersonId) {
    // Only the filter's known keys: rosterFor ignores anything else.
    const { membershipTypeId, status, householdId } = filter;
    const applied = Object.fromEntries(Object.entries({ membershipTypeId, status, householdId }).filter(([, value]) => value !== undefined));
    await recordAudit(tx, { actor: viewerPersonId, action: "roster.export", targetType: "roster", targetId: format, after: { format, filter: applied, rows: roster.rows.length } });
  }
  // No person IDs in a file: it is for reading, not for importing.
  const rows = roster.rows.map((row) => {
    const shown = { ...row, ...(row.licenseClass && { licenseClass: classes[row.licenseClass] ?? row.licenseClass }) };
    delete shown.personId;
    return shown;
  });
  return { ...roster, rows };
}

// Today in the club's time zone, for the file name.
export const today = async (tx: ClubTransaction) => clubDate(new Date(), await readSetting(tx, await currentClub(tx), "club.timeZone"));

/** The roster as a CSV file, written like the full data export, so formula-like cells are made safe. */
export async function rosterCsv(tx: ClubTransaction, viewerPersonId: string | null, filter: RosterFilter = {}): Promise<{ filename: string; csv: string }> {
  const { fields, rows } = await exportedRoster(tx, viewerPersonId, filter, "csv");
  const csv = fields.length ? toCsv(fields.map((field) => headers[field]), rows.map((row) => fields.map((field) => row[field] ?? null))) : "\uFEFF";
  return { filename: `roster-${await today(tx)}.csv`, csv };
}


/** The worker makes a person's roster PDF (ADR 0017); the payload is { personId, filter }. */
export const ROSTER_PDF_JOB = "roster.pdf";
export const ROSTER_PDF_RETRY: RetryPolicy = { limit: 1, delaySeconds: 10 };
export type RosterPdfPayload = { personId: string; filter: RosterFilter };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long a made PDF can be downloaded: after that, ask again, so a stored copy can't outlast changed choices for long. */
export const ROSTER_PDF_HOURS = 24;

/**
 * Each person's roster PDFs have a folder of their own on the uploads volume, so one can't read
 * another's. The file name holds the roster level it was made at, so it is offered only at that level.
 */
export async function rosterPdfPath(tx: ClubTransaction, clubId: string, personId: string, jobId: string, level: RosterLevel): Promise<string> {
  if (!UUID.test(personId) || !UUID.test(jobId) || !["members", "board"].includes(level)) throw new TypeError("A roster PDF needs a person and a job that are UUIDs, and a member's or the board's level");
  return join(await readSetting(tx, clubId, "uploads.path"), clubId, "roster-pdfs", personId, `${jobId}.${level}.pdf`);
}

/** The person's newest roster PDF job, whatever its state. */
export function latestRosterPdfJob(clubId: string, personId: string): Promise<JobSummary | undefined> {
  return findJob(clubId, ROSTER_PDF_JOB, { personId });
}

/**
 * The person's newest roster PDF job and its file: null when the person has only the public roster.
 * The file is offered only while it is under ROSTER_PDF_HOURS old and made at the person's roster
 * level now; otherwise their folder is emptied, so nothing they may no longer see stays on the server.
 */
export async function currentRosterPdf(tx: ClubTransaction, clubId: string, personId: string, now = new Date()): Promise<{ job: JobSummary | undefined; pdf: Buffer | null } | null> {
  const level = await rosterViewerLevel(tx, personId);
  if (level === "public") return null;
  const job = await latestRosterPdfJob(clubId, personId);
  if (job?.state !== "completed") return { job, pdf: null };
  const path = await rosterPdfPath(tx, clubId, personId, job.id, level);
  const fresh = (job.finishedAt ?? job.createdAt).getTime() > now.getTime() - ROSTER_PDF_HOURS * 3600_000;
  const pdf = fresh ? await readFile(path).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error))) : null;
  if (!pdf) await rm(dirname(path), { recursive: true, force: true });
  return { job, pdf };
}
