// The license check after each FCC import (P1-15, docs/specs/license-flags.md): member records
// take their class and expiry from fcc_license, and licenses that expired, were cancelled or
// changed class since the last check are flagged. Relative imports only: the worker runs it.
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { LICENSE_CLASSES, licenseFlag, memberRecord, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { currentClub } from "../membership/households.ts";
import { updateMemberRecord, type LicenseClass } from "../membership/record.ts";

export type LicenseState = "active" | "expired" | "cancelled";
export interface CheckCounts {
  /** Records whose call sign was in the FCC data. */
  refreshed: number;
  /** Flags added by this check. */
  flagged: number;
}

type Row = {
  person_id: string;
  call_sign: string;
  record_class: LicenseClass | null;
  previous_state: LicenseState | null;
  fcc_class: string | null;
  expires_on: string | null;
  state: LicenseState;
};

const isClass = (value: string | null): value is LicenseClass => !!value && (LICENSE_CLASSES as readonly string[]).includes(value);

/** Updates every member record in the club from fcc_license and flags what changed; inside withClub. */
export async function checkLicenses(tx: ClubTransaction): Promise<CheckCounts> {
  const clubId = await currentClub(tx);
  // C (cancelled) and T (terminated) are cancelled; E, or an expiry date in the past, is expired.
  const { rows } = await tx.execute<Row>(sql`
    select r.person_id, r.call_sign, r.license_class as record_class, r.license_state as previous_state,
      f.license_class as fcc_class, to_char(f.expires_on, 'YYYY-MM-DD') as expires_on,
      case when f.status in ('C', 'T') then 'cancelled'
        when f.status = 'E' or f.expires_on < current_date then 'expired'
        else 'active' end as state
    from member_record r join fcc_license f on f.call_sign = r.call_sign
    where r.club_id = ${clubId}
    order by r.call_sign`);
  let flagged = 0;
  for (const row of rows) {
    const fccClass = isClass(row.fcc_class) ? row.fcc_class : null;
    const flags: (typeof licenseFlag.$inferInsert)[] = [];
    if (row.state !== "active" && row.state !== row.previous_state) {
      flags.push({ clubId, personId: row.person_id, callSign: row.call_sign, kind: row.state });
    }
    if (fccClass && row.record_class && fccClass !== row.record_class) {
      flags.push({ clubId, personId: row.person_id, callSign: row.call_sign, kind: "classChanged", previousClass: row.record_class, newClass: fccClass });
    }
    await updateMemberRecord(tx, "system", row.person_id, {
      ...(fccClass ? { licenseClass: fccClass } : {}),
      ...(row.expires_on ? { licenseExpiresOn: row.expires_on } : {}),
    });
    await tx
      .update(memberRecord)
      .set({ fccRefreshedAt: sql`now()`, licenseState: row.state })
      .where(and(eq(memberRecord.clubId, clubId), eq(memberRecord.personId, row.person_id)));
    if (flags.length) await tx.insert(licenseFlag).values(flags);
    flagged += flags.length;
  }
  return { refreshed: rows.length, flagged };
}

export type LicenseFlag = Pick<typeof licenseFlag.$inferSelect, "id" | "callSign" | "kind" | "previousClass" | "newClass" | "flaggedAt">;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The person's flags that no one has cleared, newest first. */
export async function listLicenseFlags(tx: ClubTransaction, personId: string): Promise<LicenseFlag[]> {
  if (!UUID.test(personId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select({ id: licenseFlag.id, callSign: licenseFlag.callSign, kind: licenseFlag.kind, previousClass: licenseFlag.previousClass, newClass: licenseFlag.newClass, flaggedAt: licenseFlag.flaggedAt })
    .from(licenseFlag)
    .where(and(eq(licenseFlag.clubId, clubId), eq(licenseFlag.personId, personId), isNull(licenseFlag.clearedAt)))
    .orderBy(desc(licenseFlag.flaggedAt), licenseFlag.kind);
}

/**
 * Clears one of the person's flags, recording who and when, with a licenseFlag.clear audit entry.
 * Returns the flag's kind, or null (changing nothing) when it isn't this person's in the club or
 * is already cleared.
 */
export async function clearLicenseFlag(tx: ClubTransaction, actor: string, personId: string, flagId: string): Promise<LicenseFlag["kind"] | null> {
  if (!UUID.test(flagId) || !UUID.test(personId)) return null;
  const clubId = await currentClub(tx);
  const [cleared] = await tx
    .update(licenseFlag)
    .set({ clearedAt: sql`now()`, clearedBy: actor })
    .where(and(eq(licenseFlag.clubId, clubId), eq(licenseFlag.personId, personId), eq(licenseFlag.id, flagId), isNull(licenseFlag.clearedAt)))
    .returning({ personId: licenseFlag.personId, callSign: licenseFlag.callSign, kind: licenseFlag.kind });
  if (!cleared) return null;
  await recordAudit(tx, {
    actor,
    action: "licenseFlag.clear",
    targetType: "license_flag",
    targetId: flagId,
    before: null,
    after: { personId: cleared.personId, callSign: cleared.callSign, kind: cleared.kind },
  });
  return cleared.kind;
}
