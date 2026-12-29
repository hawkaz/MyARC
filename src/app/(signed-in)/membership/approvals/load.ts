import { inArray } from "drizzle-orm";
import { membershipType, type ClubTransaction } from "@/db";
import {
  applicationHistory,
  applicationPaidCents,
  countApplicationHouseholdMembers,
  getApplication,
  listApplicationFields,
  listApplicationHouseholdMembers,
  listApplications,
  listHouseholdRules,
  type ApplicationStatus,
} from "@/lib/membership";
import { can } from "@/lib/permissions";

/** The statuses the queue lists: everything not yet decided that a person may need to act on. */
export const QUEUE_STATUSES: readonly ApplicationStatus[] = ["waiting_for_approval", "needs_information", "waiting_for_payment"];

async function typeNames(tx: ClubTransaction, ids: string[]): Promise<Map<string, string>> {
  const rows = ids.length ? await tx.select({ id: membershipType.id, name: membershipType.name }).from(membershipType).where(inArray(membershipType.id, ids)) : [];
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The approvals queue, oldest submitted first, or null without membership.approve. */
export async function loadQueue(tx: ClubTransaction, viewerId: string) {
  if (!(await can(tx, viewerId, "membership.approve"))) return null;
  const lists = await Promise.all(QUEUE_STATUSES.map((status) => listApplications(tx, { status })));
  const rows = lists.flat().sort((a, b) => (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0) || a.id.localeCompare(b.id));
  const names = await typeNames(tx, [...new Set(rows.map((row) => row.membershipTypeId))]);
  const households = await countApplicationHouseholdMembers(tx, rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, typeName: names.get(row.membershipTypeId) ?? "", householdCount: households.get(row.id) ?? 0 }));
}

/** One application with its answers, payment and history, or null without membership.approve or outside the club. */
export async function loadApplication(tx: ClubTransaction, viewerId: string, id: string) {
  if (!(await can(tx, viewerId, "membership.approve"))) return null;
  const found = await getApplication(tx, id);
  if (!found || found.status === "draft") return null;
  const [fields, history, paidCents, names, members, rules] = await Promise.all([
    listApplicationFields(tx, found.membershipTypeId, { includeRetired: true }),
    applicationHistory(tx, id),
    applicationPaidCents(tx, id),
    typeNames(tx, [found.membershipTypeId]),
    listApplicationHouseholdMembers(tx, id),
    listHouseholdRules(tx, found.membershipTypeId),
  ]);
  const householdMembers = members.map((member) => ({ ...member, kind: rules.find((rule) => rule.id === member.householdRuleId)?.name ?? "" }));
  const answers = fields
    .filter((field) => Object.hasOwn(found.answers, field.id))
    .map((field) => ({ id: field.id, label: field.label, value: found.answers[field.id]! }));
  return { application: found, typeName: names.get(found.membershipTypeId) ?? "", answers, history, paidCents, householdMembers };
}
