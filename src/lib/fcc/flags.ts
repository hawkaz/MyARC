// The license check after each FCC import (P1-15, docs/specs/license-flags.md): member records
// take their class and expiry from fcc_license, and licenses that expired, were cancelled or
// changed class since the last check are flagged. Relative imports only: the worker runs it.
import { and, eq, sql } from "drizzle-orm";
import { LICENSE_CLASSES, licenseFlag, memberRecord, type ClubTransaction } from "../../db/index.ts";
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
