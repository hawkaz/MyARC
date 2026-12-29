// The roster export (P1-19, docs/specs/roster-export.md). Built only from rosterFor, the function the
// roster screen uses, so a file never holds a field or value the viewer couldn't see there.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ClubTransaction } from "../../db/index.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { recordAudit } from "../audit/index.ts";
import { findJob, type JobSummary, type RetryPolicy } from "../jobs/index.ts";
import { toCsv } from "../export/index.ts";
import { readSetting } from "../settings/index.ts";
import type { RosterField } from "../settings/club-values.ts";
import { currentClub } from "./households.ts";
import { clubDate } from "./rules.ts";
import { rosterFor, type Roster, type RosterFilter } from "./roster.ts";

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

/** Each person's roster PDFs have a folder of their own on the uploads volume, so one can't read another's. */
export async function rosterPdfPath(tx: ClubTransaction, clubId: string, personId: string, jobId: string): Promise<string> {
  if (!UUID.test(personId) || !UUID.test(jobId)) throw new TypeError("A roster PDF needs a person and a job that are UUIDs");
  return join(await readSetting(tx, clubId, "uploads.path"), clubId, "roster-pdfs", personId, `${jobId}.pdf`);
}

/** The person's newest roster PDF job, whatever its state. */
export function latestRosterPdfJob(clubId: string, personId: string): Promise<JobSummary | undefined> {
  return findJob(clubId, ROSTER_PDF_JOB, { personId });
}

/** The PDF a person's job wrote, or null when it is gone. */
export async function readRosterPdf(tx: ClubTransaction, clubId: string, personId: string, jobId: string): Promise<Buffer | null> {
  try {
    return await readFile(await rosterPdfPath(tx, clubId, personId, jobId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
