// Members changing their own details and their household's (P1-13, docs/specs/my-membership.md).
// Every function runs inside the caller's withClub transaction; queries filter on the club too.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { household, householdMember, memberChange, person, user, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { readSetting, SettingValueError, writeSetting } from "../settings/index.ts";
import { SELF_SERVICE_FIELDS, type SelfServiceField } from "../settings/club-values.ts";
import { assertPerson, currentClub, fail } from "./households.ts";
import { getMemberRecord, updateMemberRecord } from "./record.ts";
import { MAX_ADDRESS_LENGTH, MAX_PHONE_LENGTH, updateMemberContact } from "./roster.ts";

export type SelfServicePerson = { personId: string; name: string; self: boolean };
export type SelfServiceChanges = Partial<Record<SelfServiceField, string | null>>;
export type MemberChangeStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type MemberChange = {
  id: string;
  personId: string;
  personName: string;
  requestedByPersonId: string;
  requestedByName: string;
  field: SelfServiceField;
  oldValue: string | null;
  newValue: string | null;
  createdAt: Date;
};

export const MAX_PERSON_NAME_LENGTH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;

export async function getReviewedFields(tx: ClubTransaction): Promise<SelfServiceField[]> {
  return readSetting(tx, await currentClub(tx), "membership.reviewedFields");
}

/** Saves which details wait for the membership manager; audited as setting.update. */
export async function setReviewedFields(tx: ClubTransaction, actor: string, fields: SelfServiceField[]): Promise<void> {
  try {
    await writeSetting(tx, await currentClub(tx), "membership.reviewedFields", fields, actor);
  } catch (error) {
    if (error instanceof SettingValueError) fail("reviewedFields", "invalid", "Each detail is name, phone, address or call sign, at most once");
    throw error;
  }
}

/** The person, then, for a current primary member, the household's other current members by name. */
export async function selfServicePeople(tx: ClubTransaction, personId: string): Promise<SelfServicePerson[]> {
  if (!UUID.test(personId)) return [];
  const clubId = await currentClub(tx);
  const [me] = await tx
    .select({ name: person.name })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  if (!me) return [];
  const others = await tx
    .select({ personId: person.id, name: person.name })
    .from(householdMember)
    .innerJoin(household, and(eq(household.clubId, householdMember.clubId), eq(household.id, householdMember.householdId)))
    .innerJoin(person, and(eq(person.clubId, householdMember.clubId), eq(person.id, householdMember.personId)))
    .where(
      and(
        eq(householdMember.clubId, clubId),
        isNull(householdMember.removedAt),
        sql`${householdMember.personId} <> ${personId}`,
        sql`${householdMember.householdId} in (
          select household_id from household_member
          where club_id = ${clubId} and person_id = ${personId} and removed_at is null and household_rule_id is null)`,
      ),
    )
    .orderBy(asc(person.name), asc(person.id));
  return [{ personId, name: me.name, self: true }, ...others.map((other) => ({ ...other, self: false }))];
}

/** A detail as it will be stored, or the field's MembershipError. */
function clean(field: SelfServiceField, value: unknown): string | null {
  if (value !== null && value !== undefined && typeof value !== "string") fail(field, "invalid", "Must be text");
  const text = (value ?? "").replace(/\r\n?/g, "\n").trim();
  if (field === "name") {
    if (!text) fail("name", "required", "A name is required");
    if (text.length > MAX_PERSON_NAME_LENGTH) fail("name", "tooLong", `At most ${MAX_PERSON_NAME_LENGTH} characters`);
  }
  if (field === "phone" && text.length > MAX_PHONE_LENGTH) fail("phone", "tooLong", `At most ${MAX_PHONE_LENGTH} characters`);
  if (field === "address" && text.length > MAX_ADDRESS_LENGTH) fail("address", "tooLong", `At most ${MAX_ADDRESS_LENGTH} characters`);
  if (field === "callSign") {
    const callSign = text.toUpperCase();
    if (callSign && !CALL_SIGN.test(callSign)) fail("callSign", "invalid", "A call sign is 3 to 12 letters, digits or /");
    return callSign || null;
  }
  return text || null;
}

async function storedDetails(tx: ClubTransaction, clubId: string, personId: string): Promise<Record<SelfServiceField, string | null>> {
  const [row] = await tx
    .select({ name: person.name, phone: person.phone, address: person.address })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)))
    .for("update");
  return { ...row!, callSign: (await getMemberRecord(tx, personId))!.callSign };
}

/** Stores one detail with the function that owns it, each audited with the actor. */
async function store(tx: ClubTransaction, clubId: string, actor: string, personId: string, field: SelfServiceField, value: string | null): Promise<void> {
  if (field === "phone" || field === "address") return updateMemberContact(tx, actor, personId, { [field]: value });
  if (field === "callSign") return updateMemberRecord(tx, actor, personId, { callSign: value });
  const [before] = await tx
    .select({ name: person.name, userId: person.userId })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  if (!value || before!.name === value) return;
  await tx.update(person).set({ name: value }).where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  // The sign-in user mirrors the person's name.
  if (before!.userId) await tx.update(user).set({ name: value, updatedAt: new Date() }).where(and(eq(user.clubId, clubId), eq(user.id, before!.userId)));
  await recordAudit(tx, { actor, action: "memberName.update", targetType: "person", targetId: personId, before: { name: before!.name }, after: { name: value } });
}

/**
 * Changes the details of a person the actor may change (themselves, or their household's members
 * when they are its primary member). Reviewed details become pending changes instead.
 */
export async function changeOwnDetails(
  tx: ClubTransaction,
  actor: string,
  personId: string,
  changes: SelfServiceChanges,
): Promise<{ changed: SelfServiceField[]; queued: SelfServiceField[] }> {
  const allowed = await selfServicePeople(tx, actor);
  if (!allowed.some((one) => one.personId === personId)) fail("personId", "notAllowed", "You can change only your own details and your household's");
  const clubId = await currentClub(tx);
  const fields = SELF_SERVICE_FIELDS.filter((field) => field in changes);
  const next = Object.fromEntries(fields.map((field) => [field, clean(field, changes[field])])) as Record<SelfServiceField, string | null>;
  const stored = await storedDetails(tx, clubId, personId);
  const reviewed = new Set(await getReviewedFields(tx));
  const changed: SelfServiceField[] = [];
  const queued: SelfServiceField[] = [];
  for (const field of fields) {
    if (next[field] === stored[field]) continue;
    if (!reviewed.has(field)) {
      await store(tx, clubId, actor, personId, field, next[field]);
      changed.push(field);
      continue;
    }
    await tx
      .update(memberChange)
      .set({ status: "withdrawn" })
      .where(and(eq(memberChange.clubId, clubId), eq(memberChange.personId, personId), eq(memberChange.field, field), eq(memberChange.status, "pending")));
    const [{ id }] = (await tx
      .insert(memberChange)
      .values({ clubId, personId, requestedByPersonId: actor, field, oldValue: stored[field], newValue: next[field] })
      .returning({ id: memberChange.id })) as [{ id: string }];
    await recordAudit(tx, {
      actor,
      action: "memberChange.request",
      targetType: "member_change",
      targetId: id,
      after: { personId, field, oldValue: stored[field], newValue: next[field] },
    });
    queued.push(field);
  }
  return { changed, queued };
}

const requester = sql<string>`(select r.name from person r where r.club_id = ${memberChange.clubId} and r.id = ${memberChange.requestedByPersonId})`;

async function pending(tx: ClubTransaction, personIds?: string[]): Promise<MemberChange[]> {
  const clubId = await currentClub(tx);
  const ids = personIds?.filter((id) => UUID.test(id));
  if (ids && !ids.length) return [];
  const rows = await tx
    .select({
      id: memberChange.id,
      personId: memberChange.personId,
      personName: person.name,
      requestedByPersonId: memberChange.requestedByPersonId,
      requestedByName: requester,
      field: memberChange.field,
      oldValue: memberChange.oldValue,
      newValue: memberChange.newValue,
      createdAt: memberChange.createdAt,
    })
    .from(memberChange)
    .innerJoin(person, and(eq(person.clubId, memberChange.clubId), eq(person.id, memberChange.personId)))
    .where(and(eq(memberChange.clubId, clubId), eq(memberChange.status, "pending"), ids ? inArray(memberChange.personId, ids) : undefined))
    .orderBy(asc(memberChange.createdAt), asc(memberChange.id));
  return rows.map((row) => ({ ...row, field: row.field as SelfServiceField }));
}

/** Pending changes of these people, oldest first. */
export function pendingChanges(tx: ClubTransaction, personIds: string[]): Promise<MemberChange[]> {
  return pending(tx, personIds);
}

/** The club's pending changes, oldest first: the membership manager's queue. */
export function listMemberChanges(tx: ClubTransaction): Promise<MemberChange[]> {
  return pending(tx);
}

/** Approves (storing the value) or rejects a pending change; both audited. */
export async function decideMemberChange(tx: ClubTransaction, actor: string, changeId: string, decision: "approve" | "reject"): Promise<void> {
  const clubId = await currentClub(tx);
  const [change] = UUID.test(changeId)
    ? await tx
        .select()
        .from(memberChange)
        .where(and(eq(memberChange.clubId, clubId), eq(memberChange.id, changeId), eq(memberChange.status, "pending")))
        .for("update")
    : [];
  if (decision !== "approve" && decision !== "reject") fail("decision", "invalid", "Approve or reject");
  if (!change) fail("changeId", "notPending", "The change is not waiting for a decision");
  await assertPerson(tx, clubId, actor);
  const field = change.field as SelfServiceField;
  if (decision === "approve") await store(tx, clubId, actor, change.personId, field, clean(field, change.newValue));
  await tx
    .update(memberChange)
    .set({ status: decision === "approve" ? "approved" : "rejected", decidedByPersonId: actor, decidedAt: new Date() })
    .where(and(eq(memberChange.clubId, clubId), eq(memberChange.id, change.id)));
  await recordAudit(tx, {
    actor,
    action: decision === "approve" ? "memberChange.approve" : "memberChange.reject",
    targetType: "member_change",
    targetId: change.id,
    after: { personId: change.personId, field, oldValue: change.oldValue, newValue: change.newValue },
  });
}
