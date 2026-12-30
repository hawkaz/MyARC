// Planning and running a member import (P1-21, docs/specs/member-import.md, part 2b). The job
// writes people, records, households and terms directly, keeping the household and price rules
// of households.ts and members.ts. Relative imports only: the worker runs the job without @/.
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  household,
  householdMember,
  householdRule,
  memberImport,
  memberRecord,
  membershipTerm,
  membershipType,
  person,
  type ClubTransaction,
} from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { enqueue, type JobHandler, type RetryPolicy } from "../jobs/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub, fail } from "./households.ts";
import { checkRows, IMPORT_FIELDS, type ImportProblem, type ImportRow } from "./import-file.ts";
import { auditPaymentImport, planPaymentImport, storeImportedPayments, type PaymentImportCounts } from "./import-payments-run.ts";
import type { TermStatus } from "./members.ts";
import { clubDate, termFor } from "./rules.ts";

export const MEMBER_IMPORT_JOB = "membership.import";
export const MEMBER_IMPORT_RETRY: RetryPolicy = { limit: 3, delaySeconds: 30 };

export type ImportCounts = {
  rows: number;
  newPeople: number;
  matchedPeople: number;
  records: number;
  terms: number;
  households: number;
  householdMembers: number;
  unchanged: number;
};

/** What one row adds; null parts add nothing. */
type PlannedRow = {
  row: ImportRow;
  personId: string | null;
  addRecord: boolean;
  term: { membershipTypeId: string; householdRuleId: string | null; startDate: string; endDate: string | null; status: TermStatus; priceCents: number } | null;
  /** "new" for a household the import creates, keyed by the file's household; else an existing household's ID. */
  household: { target: string; ruleId: string | null; typeId: string } | null;
};

export type ImportPlan = { rows: PlannedRow[]; problems: ImportProblem[]; counts: ImportCounts };

const key = (text: string) => text.trim().toLowerCase();
const group = <T>(items: T[], by: (item: T) => string | null) => {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = by(item);
    if (k !== null) map.set(k, [...(map.get(k) ?? []), item]);
  }
  return map;
};

/** Checks an import against the file rules and the club's data, and works out what it would add. */
export async function planImport(tx: ClubTransaction, importId: string): Promise<ImportPlan> {
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  if (!found) fail("id", "notFound", "The import is not in this club");
  if (found.kind !== "members") fail("kind", "payments", "A payment import is planned with planPaymentImport");
  const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
  const fiscalYearStart = await readSetting(tx, clubId, "club.fiscalYearStart");
  const checked = checkRows(found.header, found.rows, found.mapping, today);
  const problems = [...checked.problems];
  const problem = (row: ImportRow, field: ImportProblem["field"], code: string) => problems.push({ row: row.line, field, code });

  const types = new Map((await tx.select().from(membershipType).where(eq(membershipType.clubId, clubId))).map((t) => [key(t.name), t]));
  const rules = await tx.select().from(householdRule).where(eq(householdRule.clubId, clubId));
  const people = await tx
    .select({ id: person.id, name: person.name, email: person.email, callSign: memberRecord.callSign, recordId: memberRecord.id })
    .from(person)
    .leftJoin(memberRecord, and(eq(memberRecord.clubId, person.clubId), eq(memberRecord.personId, person.id)))
    .where(eq(person.clubId, clubId));
  const byCall = new Map(people.filter((p) => p.callSign).map((p) => [p.callSign!, p]));
  const byEmail = group(people, (p) => (p.email ? key(p.email) : null));
  const byName = group(
    people.filter((p) => !p.email && !p.callSign),
    (p) => key(p.name),
  );
  const memberships = await tx
    .select({
      personId: householdMember.personId,
      householdId: householdMember.householdId,
      ruleId: householdMember.householdRuleId,
      typeId: household.membershipTypeId,
    })
    .from(householdMember)
    .innerJoin(household, and(eq(household.clubId, householdMember.clubId), eq(household.id, householdMember.householdId)))
    .where(and(eq(householdMember.clubId, clubId), isNull(householdMember.removedAt)));
  const inHousehold = new Map(memberships.map((m) => [m.personId, m]));
  const terms = await tx
    .select({ personId: membershipTerm.personId, typeId: membershipTerm.membershipTypeId, startDate: membershipTerm.startDate })
    .from(membershipTerm)
    .where(eq(membershipTerm.clubId, clubId));
  const hasTerm = new Set(terms.map((t) => `${t.personId}/${t.typeId}/${t.startDate}`));

  // Who each row is. The call sign decides; then an email shared by exactly one person; then a
  // name, only with neither. Two rows can't be one person.
  const claimed = new Set<string>();
  const planned: PlannedRow[] = checked.rows.map((row) => {
    let match = row.callSign ? byCall.get(row.callSign) : undefined;
    if (!match && row.email) {
      const same = byEmail.get(key(row.email)) ?? [];
      if (same.length > 1) problem(row, "email", "ambiguous");
      else match = same[0];
      if (match?.callSign && row.callSign && match.callSign !== row.callSign) problem(row, "callSign", "differs");
    }
    if (!match && !row.email && !row.callSign) {
      const same = byName.get(key(row.name)) ?? [];
      if (same.length === 1) match = same[0];
    }
    if (match && claimed.has(match.id)) problem(row, "name", "samePerson");
    if (match) claimed.add(match.id);
    const recordValues = row.callSign || row.licenseClass || row.licenseExpiresOn || row.arrlMember;
    return { row, personId: match?.id ?? null, addRecord: Boolean(recordValues) && !match?.recordId, term: null, household: null };
  });

  // Households: the primary's row gives the type; a matched primary already in one keeps it.
  let newHouseholds = 0;
  const seats = new Map<string, number>();
  for (const m of memberships) if (m.ruleId) seats.set(`${m.householdId}/${m.ruleId}`, (seats.get(`${m.householdId}/${m.ruleId}`) ?? 0) + 1);
  for (const [fileKey, rows] of group(planned, (p) => p.row.household?.key ?? null)) {
    const primary = rows.find((p) => p.row.household!.rule === null);
    const type = primary?.row.term ? types.get(key(primary.row.term.membershipType)) : undefined;
    if (!primary || !type) continue; // checkRows or the type check below reports it
    if (!type.householdAllowed) {
      problem(primary.row, "membershipType", "noHouseholds");
      continue;
    }
    const existing = primary.personId ? inHousehold.get(primary.personId) : undefined;
    // A matched primary must be the primary of a household of this type already, or in none.
    if (existing && (existing.typeId !== type.id || existing.ruleId !== null)) {
      problem(primary.row, "household", "differs");
      continue;
    }
    const target = existing?.householdId ?? `new:${fileKey}`;
    if (!existing) {
      primary.household = { target, ruleId: null, typeId: type.id };
      newHouseholds++;
    }
    for (const member of rows) {
      if (member === primary) continue;
      const rule = rules.find((r) => r.membershipTypeId === type.id && key(r.name) === key(member.row.household!.rule!));
      if (!rule) {
        problem(member.row, "householdRule", "unknown");
        continue;
      }
      const current = member.personId ? inHousehold.get(member.personId) : undefined;
      if (current) {
        // Already in the primary's household: they keep the rule they have.
        if (current.householdId !== existing?.householdId) problem(member.row, "household", "differs");
        continue;
      }
      const taken = (seats.get(`${target}/${rule.id}`) ?? 0) + 1;
      seats.set(`${target}/${rule.id}`, taken);
      if (taken > rule.maxMembers) problem(member.row, "householdRule", "full");
      member.household = { target, ruleId: rule.id, typeId: type.id };
    }
  }

  // Terms, priced as createMembershipTerm does: a household member of a household of the term's
  // type pays their rule's price (the one they hold, or the one the import gives them), prorated as the type is.
  for (const p of planned) {
    const { row } = p;
    // A refused term's type is checked too, so every problem shows at once.
    if (!row.term) {
      if (row.membershipType && !types.has(key(row.membershipType))) problem(row, "membershipType", "unknown");
      continue;
    }
    const type = types.get(key(row.term.membershipType));
    if (!type) {
      problem(row, "membershipType", "unknown");
      continue;
    }
    const current = p.personId ? inHousehold.get(p.personId) : undefined;
    const ruleId = p.household?.typeId === type.id ? p.household.ruleId : current?.typeId === type.id ? current.ruleId : null;
    const rule = ruleId ? rules.find((r) => r.id === ruleId) : undefined;
    const priced = termFor({ ...type, priceCents: rule?.priceCents ?? type.priceCents }, row.term.startDate, fiscalYearStart);
    const endDate = row.term.endDate ?? priced.end;
    const status = row.term.status ?? (endDate && endDate < today ? "lapsed" : "active");
    if (type.retiredAt && status !== "lapsed" && status !== "cancelled") problem(row, "membershipType", "retired");
    if (p.personId && hasTerm.has(`${p.personId}/${type.id}/${row.term.startDate}`)) continue;
    p.term = { membershipTypeId: type.id, householdRuleId: rule?.id ?? null, startDate: row.term.startDate, endDate, status, priceCents: priced.priceCents };
  }

  problems.sort((a, b) => a.row - b.row || IMPORT_FIELDS.indexOf(a.field) - IMPORT_FIELDS.indexOf(b.field));
  const counts: ImportCounts = {
    rows: planned.length,
    newPeople: planned.filter((p) => !p.personId).length,
    matchedPeople: planned.filter((p) => p.personId).length,
    records: planned.filter((p) => p.addRecord).length,
    terms: planned.filter((p) => p.term).length,
    households: newHouseholds,
    householdMembers: planned.filter((p) => p.household?.ruleId).length,
    unchanged: planned.filter((p) => p.personId && !p.addRecord && !p.term && !p.household).length,
  };
  return { rows: planned, problems, counts };
}

/** Plans an import of either kind: members (planImport) or payment history (planPaymentImport). */
async function planAny(tx: ClubTransaction, importId: string, kind: string): Promise<{ problems: { row: number; field: string; code: string }[]; counts: ImportCounts | PaymentImportCounts }> {
  return kind === "payments" ? planPaymentImport(tx, importId) : planImport(tx, importId);
}

/** Refuses an import with problems; otherwise marks it queued and queues the job that runs it. */
export async function startImport(tx: ClubTransaction, actor: string, importId: string): Promise<ImportCounts | PaymentImportCounts> {
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select({ kind: memberImport.kind })
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  if (!found) fail("id", "notFound", "The import is not in this club");
  const plan = await planAny(tx, importId, found.kind);
  const [current] = await tx
    .select({ status: memberImport.status })
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)))
    .for("update");
  if (current!.status !== "draft") fail("status", "notDraft", "The import has already started");
  if (plan.problems.length) fail("problems", "exist", "Fix the problems before importing");
  if (plan.counts.rows === 0) fail("rows", "empty", "The file has no rows to import");
  await tx
    .update(memberImport)
    .set({ status: "queued", updatedAt: sql`now()` })
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  await recordAudit(tx, { actor, action: "memberImport.start", targetType: "member_import", targetId: importId, after: { ...plan.counts } });
  // Sent last: if the transaction hasn't committed when the job runs, it sees a draft and retries.
  await enqueue(clubId, MEMBER_IMPORT_JOB, { importId, actor }, { retry: MEMBER_IMPORT_RETRY });
  return plan.counts;
}

/** Runs a queued import in the job's one transaction: everything it plans, or only its problems. */
export async function runImport(tx: ClubTransaction, actor: string, importId: string): Promise<void> {
  const clubId = await currentClub(tx);
  const [current] = await tx
    .select({ status: memberImport.status, kind: memberImport.kind })
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)))
    .for("update");
  if (!current) throw new Error("The import is gone");
  if (current.status === "draft") throw new Error("The import isn't queued yet");
  if (current.status !== "queued") return; // already run: a retry after a lost acknowledgement
  // One import at a time per club, so two imports can't both add the same person.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:member-import'), hashtext(${clubId}))`);
  if (current.kind === "payments") return runPaymentImport(tx, actor, clubId, importId);
  // Lock the club's households, as addHouseholdMember locks its one, so no add elsewhere can pass max_members meanwhile.
  await tx.select({ id: household.id }).from(household).where(eq(household.clubId, clubId)).for("update");
  const plan = await planImport(tx, importId);
  const finish = (values: Partial<typeof memberImport.$inferInsert>) =>
    tx
      .update(memberImport)
      .set({ ...values, updatedAt: sql`now()`, finishedAt: sql`now()` })
      .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  if (plan.problems.length) {
    await finish({ status: "failed", problems: plan.problems });
    await recordAudit(tx, {
      actor,
      action: "memberImport.run",
      targetType: "member_import",
      targetId: importId,
      after: { status: "failed", problems: plan.problems.length },
    });
    return;
  }
  for (const p of plan.rows) {
    if (!p.personId) {
      const [created] = await tx.insert(person).values({ clubId, name: p.row.name, email: p.row.email }).returning({ id: person.id });
      p.personId = created!.id;
    }
    if (p.addRecord) {
      const { callSign, licenseClass, licenseExpiresOn, arrlMember, arrlExpiresOn } = p.row;
      await tx.insert(memberRecord).values({ clubId, personId: p.personId, callSign, licenseClass, licenseExpiresOn, arrlMember, arrlExpiresOn });
    }
  }
  const created = new Map<string, string>();
  for (const p of plan.rows.filter((r) => r.household && r.household.ruleId === null)) {
    const [h] = await tx.insert(household).values({ clubId, membershipTypeId: p.household!.typeId }).returning({ id: household.id });
    created.set(p.household!.target, h!.id);
    await tx.insert(householdMember).values({ clubId, householdId: h!.id, personId: p.personId!, householdRuleId: null });
  }
  for (const p of plan.rows.filter((r) => r.household?.ruleId)) {
    const householdId = created.get(p.household!.target) ?? p.household!.target;
    await tx.insert(householdMember).values({ clubId, householdId, personId: p.personId!, householdRuleId: p.household!.ruleId });
  }
  for (const p of plan.rows) if (p.term) await tx.insert(membershipTerm).values({ clubId, personId: p.personId!, ...p.term });
  await finish({ status: "done", counts: plan.counts, problems: [] });
  await recordAudit(tx, { actor, action: "memberImport.run", targetType: "member_import", targetId: importId, after: { status: "done", ...plan.counts } });
}

// Payment history: everything new, or only the problems, as for members.
async function runPaymentImport(tx: ClubTransaction, actor: string, clubId: string, importId: string): Promise<void> {
  const plan = await planPaymentImport(tx, importId);
  const failed = plan.problems.length > 0;
  if (!failed) await storeImportedPayments(tx, plan);
  await tx
    .update(memberImport)
    .set({
      ...(failed ? { status: "failed" as const, problems: plan.problems } : { status: "done" as const, counts: plan.counts, problems: [] }),
      updatedAt: sql`now()`,
      finishedAt: sql`now()`,
    })
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, importId)));
  await auditPaymentImport(tx, actor, importId, failed ? { status: "failed", problems: plan.problems.length } : { status: "done", ...plan.counts });
}

export const memberImportJob: JobHandler<{ importId: string; actor: string }> = async ({ tx, payload }) => {
  await runImport(tx, payload.actor, payload.importId);
};
