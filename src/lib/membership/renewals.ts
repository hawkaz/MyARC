// Renewals, grace period and lapse (P1-11, docs/specs/renewals.md). Relative imports only, because
// the worker runs the daily job and the payment webhooks load renewTerm without the @/ alias.
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub, MembershipError } from "./households.ts";
import { createMembershipTerm, quoteTerm, setMembershipTermStatus } from "./members.ts";
import { clubDate } from "./rules.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for term t when its person has a later term that is pending or current: the term was renewed. */
export const renewed = (t: string) =>
  sql.raw(`exists (select 1 from membership_term n where n.club_id = ${t}.club_id and n.person_id = ${t}.person_id
    and n.status in ('pending', 'active', 'grace') and n.start_date > ${t}.end_date)`);

/** The day after a YYYY-MM-DD date. */
function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Moves the club's expiring terms that weren't renewed: to grace the day after expiry, to lapsed
 * the day after expiry plus the grace period. today is the club's date (YYYY-MM-DD). People another
 * transaction holds are skipped until the next run, and a second run on the same day finds nothing
 * to move. Returns the terms it lapsed.
 */
export async function updateTermStatuses(tx: ClubTransaction, today: string): Promise<string[]> {
  const clubId = await currentClub(tx);
  const graceDays = await readSetting(tx, clubId, "renewals.graceDays");
  const due = (t: string) => sql`${sql.raw(t)}.club_id = ${clubId} and ${sql.raw(t)}.end_date < ${today}::date and not ${renewed(t)}
    and (${sql.raw(t)}.status = 'active' or (${sql.raw(t)}.status = 'grace' and ${today}::date > ${sql.raw(t)}.end_date + ${graceDays}::int))`;
  const { rows: candidates } = await tx.execute<{ id: string; person_id: string }>(sql`
    select t.id, t.person_id from membership_term t where ${due("t")} order by t.end_date, t.id`);
  const lapsed: string[] = [];
  for (const candidate of candidates) {
    // The person is locked first, as renewTerm does, and the term read again in a new statement,
    // so a renewal that committed meanwhile is seen and the term is left alone.
    if (!(await lockPerson(tx, clubId, candidate.person_id, true))) continue;
    const { rows } = await tx.execute<{ next: "grace" | "lapsed" }>(sql`
      select case when ${today}::date > t.end_date + ${graceDays}::int then 'lapsed' else 'grace' end as next
      from membership_term t where t.id = ${candidate.id} and ${due("t")}`);
    const next = rows[0]?.next;
    if (!next) continue;
    await setMembershipTermStatus(tx, "system", candidate.id, next);
    if (next === "lapsed") lapsed.push(candidate.id);
  }
  return lapsed;
}

/**
 * Locks a person's row, which serializes renewing and moving their terms. With skip, a person
 * another transaction holds is skipped (false) rather than waited for.
 */
async function lockPerson(tx: ClubTransaction, clubId: string, personId: string, skip = false): Promise<boolean> {
  const { rows } = await tx.execute(
    sql`select 1 from person where club_id = ${clubId} and id = ${personId} for update${sql.raw(skip ? " skip locked" : "")}`,
  );
  return rows.length > 0;
}

/** What has been paid for a term's renewal: gross less refunds of its renewal payments. */
async function renewalPaidCents(tx: ClubTransaction, clubId: string, termId: string): Promise<number> {
  const { rows } = await tx.execute<{ cents: string }>(sql`
    select coalesce(sum(p.gross_cents), 0) - coalesce((select sum(r.amount_cents) from refund r join payment q on q.club_id = r.club_id and q.id = r.payment_id
      where q.club_id = ${clubId} and q.purpose_type = 'renewal' and q.purpose_id = ${termId}), 0) as cents
    from payment p where p.club_id = ${clubId} and p.purpose_type = 'renewal' and p.purpose_id = ${termId}`);
  return Number(rows[0]?.cents ?? 0);
}

/** The next term's join date: the day after expiry, or the club's date for a lapsed term. */
async function renewalJoinDate(tx: ClubTransaction, clubId: string, status: string, endDate: string): Promise<string> {
  return status === "lapsed" ? clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone")) : nextDay(endDate);
}

/**
 * What renewing a current term costs: the next term's price as renewTerm would create it, less
 * what was already paid for the renewal. Throws MembershipError for a retired type.
 */
export async function renewalDue(
  tx: ClubTransaction,
  term: { termId: string; personId: string; membershipTypeId: string; endDate: string; status: string },
): Promise<{ priceCents: number; dueCents: number }> {
  const clubId = await currentClub(tx);
  const joinDate = await renewalJoinDate(tx, clubId, term.status, term.endDate);
  const { priceCents } = await quoteTerm(tx, { personId: term.personId, membershipTypeId: term.membershipTypeId, joinDate });
  return { priceCents, dueCents: Math.max(priceCents - (await renewalPaidCents(tx, clubId, term.termId)), 0) };
}

/** Thrown inside the savepoint to undo a renewal the payments don't cover. */
class ShortPayment extends Error {}

/**
 * Renews a term from its renewal payments (purpose `renewal`, purpose ID the term's ID): creates
 * the next term on the same type, active, from the day after expiry (from the club's date for a
 * lapsed term), and moves a term in grace back to active. Renews nothing, returning null, for an
 * unknown or never-expiring term, one already renewed, a retired type, or payments less than the
 * new term's price. Call it inside the transaction that recorded the payment.
 */
export async function renewTerm(tx: ClubTransaction, actor: string, termId: string): Promise<string | null> {
  if (!UUID.test(termId)) return null;
  const clubId = await currentClub(tx);
  const { rows: owner } = await tx.execute<{ person_id: string }>(sql`select person_id from membership_term where club_id = ${clubId} and id = ${termId}`);
  if (!owner[0]) return null;
  // Locking the person first serializes two payments for one term and the daily job; the term is
  // then read in a new statement, so a renewal that committed while this waited is seen.
  await lockPerson(tx, clubId, owner[0].person_id);
  const { rows } = await tx.execute<{ person_id: string; membership_type_id: string; end_date: string; status: string; renewed: boolean }>(sql`
    select t.person_id, t.membership_type_id, t.end_date::text, t.status, ${renewed("t")} as renewed
    from membership_term t
    where t.club_id = ${clubId} and t.id = ${termId} and t.end_date is not null and t.status in ('active', 'grace', 'lapsed')
    for update of t`);
  const term = rows[0];
  if (!term || term.renewed) return null;
  const paidCents = await renewalPaidCents(tx, clubId, termId);
  const joinDate = await renewalJoinDate(tx, clubId, term.status, term.end_date);
  try {
    return await tx.transaction(async (sp) => {
      const id = await createMembershipTerm(sp, actor, { personId: term.person_id, membershipTypeId: term.membership_type_id, joinDate, status: "active" });
      const { rows: created } = await sp.execute<{ price_cents: number }>(sql`select price_cents from membership_term where club_id = ${clubId} and id = ${id}`);
      if (paidCents < created[0]!.price_cents) throw new ShortPayment();
      if (term.status === "grace") await setMembershipTermStatus(sp, actor, termId, "active");
      // The term's one-click renewal links are used up with the renewal (docs/specs/renewal-links.md).
      await sp.execute(sql`update renewal_link set used_at = now() where club_id = ${clubId} and membership_term_id = ${termId} and used_at is null`);
      return id;
    });
  } catch (error) {
    if (error instanceof ShortPayment || error instanceof MembershipError) return null;
    throw error;
  }
}

