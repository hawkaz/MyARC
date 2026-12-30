// The positions a person holds today, for `can` in src/lib/permissions, which registers this
// as a subject source. It imports only the database, so permissions and positions don't import each other.
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { positionTerm, type ClubTransaction } from "../../db/index.ts";

/** Positions whose term covers today: started on or before today, and not yet ended. */
export async function heldPositions(tx: ClubTransaction, personId: string): Promise<{ positions: string[] }> {
  const today = sql`current_date`;
  const rows = await tx
    .select({ positionId: positionTerm.positionId })
    .from(positionTerm)
    .where(
      and(
        eq(positionTerm.clubId, sql`nullif(current_setting('app.club_id', true), '')::uuid`),
        eq(positionTerm.personId, personId),
        lte(positionTerm.startDate, today),
        or(isNull(positionTerm.endDate), gt(positionTerm.endDate, today)),
      ),
    );
  return { positions: rows.map((row) => row.positionId) };
}
