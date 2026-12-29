// The roster export (P1-19, docs/specs/roster-export.md). Built only from rosterFor, the function the
// roster screen uses, so a file never holds a field or value the viewer couldn't see there.
import type { ClubTransaction } from "../../db/index.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { recordAudit } from "../audit/index.ts";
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

