// What a manual payment can be recorded against (docs/specs/manual-payments.md): applications
// waiting for payment, with what is still due, and members' expiring terms not yet renewed.
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "@/db";
import { renewed } from "@/lib/membership/renewals";

export type Purpose = { id: string; kind: "application" | "renewal"; name: string; typeName: string; dueCents: number; endDate: string | null };

export async function loadPurposes(tx: ClubTransaction, clubId: string): Promise<Purpose[]> {
  const { rows: applications } = await tx.execute<{ id: string; name: string; type_name: string; due: string }>(sql`
    select a.id, a.name, mt.name as type_name,
      coalesce(a.price_cents, 0) - coalesce((select sum(p.gross_cents) from payment p where p.club_id = a.club_id and p.purpose_type = 'application' and p.purpose_id = a.id::text), 0)
        + coalesce((select sum(r.amount_cents) from refund r join payment q on q.club_id = r.club_id and q.id = r.payment_id
          where q.club_id = a.club_id and q.purpose_type = 'application' and q.purpose_id = a.id::text), 0) as due
    from application a join membership_type mt on mt.club_id = a.club_id and mt.id = a.membership_type_id
    where a.club_id = ${clubId} and a.status = 'waiting_for_payment'
    order by a.name, a.id`);
  const { rows: terms } = await tx.execute<{ id: string; name: string; type_name: string; price: number; end_date: string }>(sql`
    select t.id, pe.name, mt.name as type_name, mt.price_cents as price, t.end_date::text
    from membership_term t
    join person pe on pe.club_id = t.club_id and pe.id = t.person_id
    join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
    where t.club_id = ${clubId} and t.end_date is not null and t.status in ('active', 'grace', 'lapsed') and not ${renewed("t")}
    order by pe.name, t.end_date, t.id`);
  return [
    ...applications.map((a) => ({ id: `application:${a.id}`, kind: "application" as const, name: a.name, typeName: a.type_name, dueCents: Math.max(0, Number(a.due)), endDate: null })),
    ...terms.map((t) => ({ id: `renewal:${t.id}`, kind: "renewal" as const, name: t.name, typeName: t.type_name, dueCents: Number(t.price), endDate: t.end_date })),
  ];
}
