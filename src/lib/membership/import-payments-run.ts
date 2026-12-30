// Planning and running a payment history import (P1-21, docs/specs/payment-import.md, part 2).
// Imported payments are stored with provider "import": no adapter has that name, so nothing ever
// sends them, or a refund of one, to a processor. Relative imports only: the worker runs this.
import { and, eq } from "drizzle-orm";
import { memberImport, memberRecord, payment, person, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub, fail } from "./households.ts";
import { checkPaymentRows, PAYMENT_IMPORT_FIELDS, type PaymentImportProblem, type PaymentImportRow, type PaymentTotals } from "./import-payments.ts";
import { clubDate } from "./rules.ts";

/** The provider name every imported payment carries. */
export const IMPORT_PROVIDER = "import";

export type PaymentImportCounts = PaymentTotals & { newPayments: number; recorded: number; payers: number };
type PlannedPayment = { row: PaymentImportRow; personId: string | null; personName: string | null; key: string | null; isNew: boolean };
export type PaymentImportPlan = { rows: PlannedPayment[]; problems: PaymentImportProblem[]; counts: PaymentImportCounts };

const key = (text: string) => text.trim().toLowerCase();
const group = <T>(items: T[], by: (item: T) => string | null) => {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = by(item);
    if (k !== null) map.set(k, [...(map.get(k) ?? []), item]);
  }
  return map;
};

/** Checks a payment import against the file rules and the club's people, and works out which payments are new. */
export async function planPaymentImport(tx: ClubTransaction, importId: string): Promise<PaymentImportPlan> {
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  if (!found) fail("id", "notFound", "The import is not in this club");
  const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
  const checked = checkPaymentRows(found.header, found.rows, found.mapping, today);
  const problems = [...checked.problems];
  const problem = (row: PaymentImportRow, field: PaymentImportProblem["field"], code: string) => problems.push({ row: row.line, field, code });

  const people = await tx
    .select({ id: person.id, name: person.name, email: person.email, callSign: memberRecord.callSign })
    .from(person)
    .leftJoin(memberRecord, and(eq(memberRecord.clubId, person.clubId), eq(memberRecord.personId, person.id)))
    .where(eq(person.clubId, clubId));
  const byCall = new Map(people.filter((p) => p.callSign).map((p) => [p.callSign!, p]));
  const byEmail = group(people, (p) => (p.email ? key(p.email) : null));
  const byName = group(people, (p) => key(p.name));
  const stored = await tx
    .select({ id: payment.providerPaymentId })
    .from(payment)
    .where(and(eq(payment.clubId, clubId), eq(payment.provider, IMPORT_PROVIDER)));
  const recorded = new Set(stored.map((p) => p.id));

  // Who paid: the call sign decides; then an email shared by exactly one person; then, with neither, a name shared by exactly one.
  const occurrences = new Map<string, number>();
  const planned = checked.rows.map((row): PlannedPayment => {
    let match = row.callSign ? byCall.get(row.callSign) : undefined;
    let ambiguous = false;
    if (!match && row.email) {
      const same = byEmail.get(key(row.email)) ?? [];
      if (same.length > 1) {
        problem(row, "email", "ambiguous");
        ambiguous = true;
      } else match = same[0];
      if (match?.callSign && row.callSign && match.callSign !== row.callSign) problem(row, "callSign", "differs");
    }
    if (!match && !row.email && !row.callSign && row.name) {
      const same = byName.get(key(row.name)) ?? [];
      if (same.length > 1) {
        problem(row, "name", "ambiguous");
        ambiguous = true;
      } else match = same[0];
    }
    const hasPayer = row.name || row.email || row.callSign;
    if (!match && !ambiguous && hasPayer) problem(row, "payer", "notFound");
    const personName = match?.name ?? null;
    if (!match || !row.paidOn || row.amountCents === null) return { row, personId: match?.id ?? null, personName, key: null, isNew: false };
    // The same payment on a later run, or in a new upload of the file, gets the same key.
    let paymentKey = row.reference ? `ref:${row.reference}` : `row:${match.id}:${row.paidOn}:${row.amountCents}`;
    if (!row.reference) {
      // n counts identical payments earlier in the file, so the first is 0.
      const n = occurrences.get(paymentKey) ?? 0;
      occurrences.set(paymentKey, n + 1);
      paymentKey = `${paymentKey}:${n}`;
    }
    return { row, personId: match.id, personName, key: paymentKey, isNew: !recorded.has(paymentKey) };
  });

  const order = (field: PaymentImportProblem["field"]) => (field === "payer" ? -1 : PAYMENT_IMPORT_FIELDS.indexOf(field));
  problems.sort((a, b) => a.row - b.row || order(a.field) - order(b.field));
  const counts: PaymentImportCounts = {
    ...checked.totals,
    newPayments: planned.filter((p) => p.isNew).length,
    recorded: planned.filter((p) => p.key && !p.isNew).length,
    payers: new Set(planned.map((p) => p.personId).filter(Boolean)).size,
  };
  return { rows: planned, problems, counts };
}

/**
 * Stores each new payment of a planned import with no problems, in the job's transaction. The
 * payment tables are append-only; a payment stored by an earlier run is left as it is.
 */
export async function storeImportedPayments(tx: ClubTransaction, plan: PaymentImportPlan): Promise<number> {
  let added = 0;
  for (const p of plan.rows) {
    if (!p.isNew || !p.key) continue;
    const { paidOn, amountCents, feeCents, purpose } = p.row;
    const [row] = await tx
      .insert(payment)
      .values({
        provider: IMPORT_PROVIDER,
        providerPaymentId: p.key,
        payerPersonId: p.personId,
        purposeType: purpose!,
        purposeId: null,
        currency: "USD",
        grossCents: amountCents!,
        feeCents: feeCents!,
        netCents: amountCents! - feeCents!,
        // The file has dates only; noon UTC is the same calendar date in every US time zone.
        paidAt: new Date(`${paidOn}T12:00:00Z`),
      })
      .onConflictDoNothing()
      .returning({ id: payment.id });
    if (row) added++;
  }
  return added;
}

/** The audit entry for a finished payment import: counts and totals only, no payer details. */
export async function auditPaymentImport(tx: ClubTransaction, actor: string, importId: string, after: Record<string, unknown>): Promise<void> {
  await recordAudit(tx, { actor, action: "paymentImport.run", targetType: "member_import", targetId: importId, after });
}
