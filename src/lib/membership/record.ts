// Member records: license details and ARRL membership (P1-14, docs/specs/member-record.md).
// Every function runs inside the caller's withClub transaction; queries filter on the club too.
// Relative imports only: the worker runs the FCC license check (src/lib/fcc/flags.ts) with plain Node.
import { and, eq, sql } from "drizzle-orm";
import { LICENSE_CLASSES, memberRecord, person, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { assertPerson, currentClub, fail } from "./households.ts";
import { currentMembers } from "./members.ts";

export type LicenseClass = (typeof LICENSE_CLASSES)[number];
export type MemberRecord = {
  personId: string;
  callSign: string | null;
  licenseClass: LicenseClass | null;
  licenseExpiresOn: string | null;
  arrlMember: boolean;
  arrlExpiresOn: string | null;
  fccRefreshedAt: Date | null;
};
export type MemberRecordChanges = Partial<Pick<MemberRecord, "callSign" | "licenseClass" | "licenseExpiresOn" | "arrlMember" | "arrlExpiresOn">>;
export type ArrlShare = { voting: number; arrl: number; share: number | null };

const EDITABLE = ["callSign", "licenseClass", "licenseExpiresOn", "arrlMember", "arrlExpiresOn"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;

const columns = {
  personId: memberRecord.personId,
  callSign: memberRecord.callSign,
  licenseClass: memberRecord.licenseClass,
  licenseExpiresOn: memberRecord.licenseExpiresOn,
  arrlMember: memberRecord.arrlMember,
  arrlExpiresOn: memberRecord.arrlExpiresOn,
  fccRefreshedAt: memberRecord.fccRefreshedAt,
};

/** A person's record; an empty one when they have none yet; null for a person not in the club. */
export async function getMemberRecord(tx: ClubTransaction, personId: string): Promise<MemberRecord | null> {
  if (!UUID.test(personId)) return null;
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select({ id: person.id, record: columns })
    .from(person)
    .leftJoin(memberRecord, and(eq(memberRecord.clubId, person.clubId), eq(memberRecord.personId, person.id)))
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  if (!found) return null;
  return found.record ?? { personId, callSign: null, licenseClass: null, licenseExpiresOn: null, arrlMember: false, arrlExpiresOn: null, fccRefreshedAt: null };
}

const empty = (value: unknown) => value === null || value === undefined || (typeof value === "string" && !value.trim());

function calendarDate(field: string, value: unknown): string | null {
  if (empty(value)) return null;
  const text = typeof value === "string" ? value.trim() : "";
  const parsed = new Date(`${text}T00:00:00Z`);
  // PostgreSQL has no year 0; a month or day out of range doesn't parse, and February 30 rolls over.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text.startsWith("0000") || Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(text)) {
    fail(field, "invalid", "Not a calendar date (YYYY-MM-DD)");
  }
  return text;
}

/**
 * Changes a person's record, creating it if there is none, and audits the fields that changed.
 * Fields left out keep their value; turning ARRL membership off clears its expiry.
 */
export async function updateMemberRecord(tx: ClubTransaction, actor: string, personId: string, changes: MemberRecordChanges): Promise<void> {
  const clubId = await currentClub(tx);
  await assertPerson(tx, clubId, personId);
  // Locking the person serializes changes to one record, including two that would both create it.
  await tx.select({ id: person.id }).from(person).where(and(eq(person.clubId, clubId), eq(person.id, personId))).for("update");
  const [stored] = await tx
    .select(columns)
    .from(memberRecord)
    .where(and(eq(memberRecord.clubId, clubId), eq(memberRecord.personId, personId)))
    .for("update");
  const before = stored ?? (await getMemberRecord(tx, personId))!;
  const next = { ...before };
  if ("callSign" in changes) {
    const callSign = empty(changes.callSign) ? null : String(changes.callSign).trim().toUpperCase();
    if (callSign && !CALL_SIGN.test(callSign)) fail("callSign", "invalid", "A call sign is 3 to 12 letters, digits or /");
    next.callSign = callSign;
  }
  if ("licenseClass" in changes) {
    const licenseClass = empty(changes.licenseClass) ? null : changes.licenseClass!;
    if (licenseClass && !LICENSE_CLASSES.includes(licenseClass)) fail("licenseClass", "unknown", "Not a license class");
    next.licenseClass = licenseClass;
  }
  if ("licenseExpiresOn" in changes) next.licenseExpiresOn = calendarDate("licenseExpiresOn", changes.licenseExpiresOn);
  if ("arrlMember" in changes) {
    if (typeof changes.arrlMember !== "boolean") fail("arrlMember", "invalid", "ARRL membership must be yes or no");
    next.arrlMember = changes.arrlMember;
    if (!next.arrlMember) next.arrlExpiresOn = null;
  }
  if ("arrlExpiresOn" in changes) {
    const arrlExpiresOn = calendarDate("arrlExpiresOn", changes.arrlExpiresOn);
    if (arrlExpiresOn && !next.arrlMember) fail("arrlExpiresOn", "notMember", "An ARRL expiry needs ARRL membership");
    next.arrlExpiresOn = arrlExpiresOn;
  }
  if (next.callSign && next.callSign !== before.callSign) {
    const [taken] = await tx
      .select({ id: memberRecord.id })
      .from(memberRecord)
      .where(and(eq(memberRecord.clubId, clubId), eq(memberRecord.callSign, next.callSign)));
    if (taken) fail("callSign", "taken", "Another person has this call sign");
  }
  const changed = EDITABLE.filter((key) => next[key] !== before[key]);
  if (!changed.length) return;
  const values = Object.fromEntries(EDITABLE.map((key) => [key, next[key]])) as Required<MemberRecordChanges>;
  try {
    await tx
      .insert(memberRecord)
      .values({ clubId, personId, ...values })
      .onConflictDoUpdate({ target: [memberRecord.clubId, memberRecord.personId], set: { ...values, updatedAt: sql`now()` } });
  } catch (error) {
    // Two people's records can claim one call sign at once; the unique constraint catches the second.
    if ((error as { cause?: { constraint?: string } }).cause?.constraint === "member_record_club_call_sign_unique") {
      fail("callSign", "taken", "Another person has this call sign");
    }
    throw error;
  }
  await recordAudit(tx, {
    actor,
    action: "memberRecord.update",
    targetType: "member_record",
    targetId: personId,
    before: Object.fromEntries(changed.map((key) => [key, before[key]])),
    after: Object.fromEntries(changed.map((key) => [key, next[key]])),
  });
}

/** The voting members, how many of them have a current ARRL membership, and that share (null with no voters). */
export async function arrlShare(tx: ClubTransaction): Promise<ArrlShare> {
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<{ voting: number; arrl: number }>(sql`
    with current_members as (${currentMembers(clubId)})
    select
      count(*)::int as voting,
      count(*) filter (where r.arrl_member and (r.arrl_expires_on is null or r.arrl_expires_on >= current_date))::int as arrl
    from current_members c
    left join member_record r on r.club_id = ${clubId} and r.person_id = c.person_id
    where c.votes`);
  const { voting, arrl } = rows[0]!;
  return { voting, arrl, share: voting ? arrl / voting : null };
}
