// Membership applications and their status history (P1-03, P1-05, docs/specs/applications.md).
// Every function runs inside the caller's withClub transaction, so a change, its event and its
// audit entry commit or roll back together. Audit entries name what changed, not the applicant's
// details or messages, which stay in the application and its events.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { application, applicationEvent, APPLICATION_STATUSES, LICENSE_LOOKUPS, membershipType, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";
import {
  checkHouseholdMembers,
  householdMemberKey,
  listApplicationHouseholdMembers,
  storeHouseholdMembers,
  type HouseholdMemberInput,
} from "./application-household.ts";
import { checkAnswers, listApplicationFields, type AnswerProblem } from "./fields.ts";
import { listHouseholdRules } from "./households.ts";
import { termForClub } from "./terms.ts";

export type Application = typeof application.$inferSelect;
export type ApplicationEvent = typeof applicationEvent.$inferSelect;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** What the applicant fills in. Optional details can be null. */
export type ApplicationInput = {
  membershipTypeId: string;
  name: string;
  email: string;
  callSign?: string | null;
  licenseClass?: string | null;
  licenseExpiresOn?: string | null;
  licenseLookup?: (typeof LICENSE_LOOKUPS)[number] | null;
  answers?: Record<string, unknown>;
  /** Household members, for a type that allows them (docs/specs/application-household-members.md). */
  householdMembers?: HouseholdMemberInput[];
};
const DETAILS = ["membershipTypeId", "name", "email", "callSign", "licenseClass", "licenseExpiresOn", "licenseLookup", "answers"] as const;

/**
 * The moves changeApplicationStatus allows (spec, "Statuses and transitions"). Moving to submitted
 * is submitApplication's, so answers are checked first.
 */
export const TRANSITIONS: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  draft: [],
  submitted: ["waiting_for_payment", "waiting_for_approval", "needs_information", "approved", "rejected"],
  waiting_for_payment: ["waiting_for_approval", "needs_information", "approved", "rejected"],
  waiting_for_approval: ["needs_information", "approved", "rejected"],
  needs_information: ["rejected"],
  approved: [],
  rejected: [],
};
const NEEDS_MESSAGE: readonly ApplicationStatus[] = ["needs_information", "rejected"];
const EDITABLE: readonly ApplicationStatus[] = ["draft", "needs_information"];

/** Input that breaks a rule, a move the table doesn't allow, or an application not in the club. */
export class ApplicationError extends Error {
  override name = "ApplicationError";
  constructor(
    readonly field: string,
    readonly code: string,
    message: string,
    /** The answers' problems, when field is "answers". */
    readonly problems: AnswerProblem[] = [],
  ) {
    super(message);
  }
}

export const MAX_MESSAGE_LENGTH = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;

function fail(field: string, code: string, message: string, problems?: AnswerProblem[]): never {
  throw new ApplicationError(field, code, message, problems);
}

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Applications must run inside withClub");
  return clubId;
}

async function openType(tx: ClubTransaction, clubId: string, typeId: string) {
  if (!UUID.test(typeId)) fail("membershipTypeId", "notFound", "The membership type is not in this club");
  const [type] = await tx
    .select()
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, typeId)));
  if (!type) fail("membershipTypeId", "notFound", "The membership type is not in this club");
  if (type.retiredAt) fail("membershipTypeId", "retired", "The membership type is no longer offered");
  return type;
}

const optional = (value: string | null | undefined) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Checks the applicant's details, and the answers against the type's offered fields. Stored
 * answers to fields retired since keep their place, so an edit doesn't erase them.
 */
async function validate(tx: ClubTransaction, clubId: string, input: ApplicationInput, complete: boolean, stored: Record<string, unknown> = {}) {
  const type = await openType(tx, clubId, input.membershipTypeId);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) fail("name", "required", "A name is required");
  if (name.length > 200) fail("name", "tooLong", "The name is longer than 200 characters");
  const email = typeof input.email === "string" ? input.email.trim() : "";
  if (!email) fail("email", "required", "An email address is required");
  if (email.length > 254 || !EMAIL.test(email)) fail("email", "invalid", "Not an email address");
  const callSign = optional(input.callSign)?.toUpperCase() ?? null;
  if (callSign && !CALL_SIGN.test(callSign)) fail("callSign", "invalid", "Not a call sign");
  const licenseClass = optional(input.licenseClass);
  if (licenseClass && licenseClass.length > 50) fail("licenseClass", "tooLong", "The license class is longer than 50 characters");
  const licenseExpiresOn = optional(input.licenseExpiresOn);
  if (licenseExpiresOn && !checkAnswers([{ id: "d", kind: "date", choices: [], required: false }], { d: licenseExpiresOn }, { complete }).ok) {
    fail("licenseExpiresOn", "notDate", "Not a date");
  }
  const licenseLookup = input.licenseLookup ?? null;
  if (licenseLookup !== null && !LICENSE_LOOKUPS.includes(licenseLookup)) fail("licenseLookup", "unknown", "Unknown lookup result");
  const fields = await listApplicationFields(tx, input.membershipTypeId, { includeRetired: true });
  const checked = checkAnswers(
    fields.filter((field) => !field.retiredAt),
    input.answers ?? {},
    { complete },
  );
  if (!checked.ok) fail("answers", "invalid", "Some answers are missing or invalid", checked.problems);
  const kept = fields.filter((field) => field.retiredAt && Object.hasOwn(stored, field.id)).map((field) => [field.id, stored[field.id]]);
  const answers = { ...Object.fromEntries(kept), ...checked.answers } as Record<string, string | boolean>;
  const householdMembers = await checkHouseholdMembers(tx, clubId, type, input.householdMembers, callSign, fail);
  return { values: { membershipTypeId: input.membershipTypeId, name, email, callSign, licenseClass, licenseExpiresOn, licenseLookup, answers }, householdMembers, type };
}

// jsonb keeps keys in its own order, so compare answers by key, not by JSON text.
function same(a: unknown, b: unknown): boolean {
  const sorted = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? JSON.stringify(Object.entries(value).sort(([x], [y]) => x.localeCompare(y)))
      : JSON.stringify(value);
  return sorted(a) === sorted(b);
}

function checkMessage(message: unknown): string {
  const text = typeof message === "string" ? message.trim() : "";
  if (text.length > MAX_MESSAGE_LENGTH) fail("message", "tooLong", `The message is longer than ${MAX_MESSAGE_LENGTH} characters`);
  return text;
}

async function findForChange(tx: ClubTransaction, clubId: string, id: string): Promise<Application> {
  if (!UUID.test(id)) fail("id", "notFound", "The application is not in this club");
  const [found] = await tx
    .select()
    .from(application)
    .where(and(eq(application.clubId, clubId), eq(application.id, id)))
    .for("update");
  if (!found) fail("id", "notFound", "The application is not in this club");
  return found;
}

/** Writes the event and its audit entry for a status change or a message. */
async function recordEvent(
  tx: ClubTransaction,
  actor: string,
  applicationId: string,
  event: { from: ApplicationStatus | null; to: ApplicationStatus | null; message: string; fromApplicant: boolean },
): Promise<string> {
  const [created] = await tx
    .insert(applicationEvent)
    .values({ applicationId, actor, fromStatus: event.from, toStatus: event.to, message: event.message, fromApplicant: event.fromApplicant })
    .returning({ id: applicationEvent.id });
  const eventId = created!.id;
  const withMessage = event.message !== "";
  await recordAudit(
    tx,
    event.to === null
      ? { actor, action: "application.message", targetType: "application", targetId: applicationId, after: { eventId, fromApplicant: event.fromApplicant } }
      : {
          actor,
          action: "application.status",
          targetType: "application",
          targetId: applicationId,
          before: { status: event.from },
          after: { status: event.to, eventId, withMessage, fromApplicant: event.fromApplicant },
        },
  );
  return eventId;
}

/** Stores a draft application and returns its ID. Answers may be partial. */
export async function createApplication(
  tx: ClubTransaction,
  actor: string,
  input: ApplicationInput,
  options: { fromApplicant?: boolean } = {},
): Promise<string> {
  const clubId = await currentClub(tx);
  const { values, householdMembers } = await validate(tx, clubId, input, false);
  const [created] = await tx
    .insert(application)
    .values({ ...values, clubId, status: "draft" })
    .returning({ id: application.id });
  await storeHouseholdMembers(tx, clubId, created!.id, householdMembers);
  await recordEvent(tx, actor, created!.id, { from: null, to: "draft", message: "", fromApplicant: options.fromApplicant ?? true });
  return created!.id;
}

/** Changes a draft, or an application that needs information. Audits the names of the changed details. */
export async function updateApplication(tx: ClubTransaction, actor: string, id: string, changes: Partial<ApplicationInput>): Promise<void> {
  const clubId = await currentClub(tx);
  const current = await findForChange(tx, clubId, id);
  if (!EDITABLE.includes(current.status)) fail("status", "notEditable", "The application can't be changed now");
  const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const storedMembers = await listApplicationHouseholdMembers(tx, id);
  const { values: after, householdMembers } = await validate(tx, clubId, { ...current, householdMembers: storedMembers, ...given } as ApplicationInput, false, current.answers);
  const changed: string[] = DETAILS.filter((key) => !same(current[key], after[key]));
  const membersChanged = householdMemberKey(householdMembers) !== householdMemberKey(storedMembers);
  if (membersChanged) changed.push("householdMembers");
  if (changed.length === 0) return;
  await tx
    .update(application)
    .set({ ...after, updatedAt: sql`now()` })
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  if (membersChanged) await storeHouseholdMembers(tx, clubId, id, householdMembers);
  await recordAudit(tx, { actor, action: "application.update", targetType: "application", targetId: id, after: { changed } });
}

/**
 * Sends a draft, or the answer to a request for information, to the club: checks every required
 * answer, sets the amount due from the type's term rules and moves the application to submitted.
 */
export async function submitApplication(
  tx: ClubTransaction,
  actor: string,
  id: string,
  options: { message?: string; fromApplicant?: boolean } = {},
): Promise<void> {
  const clubId = await currentClub(tx);
  const current = await findForChange(tx, clubId, id);
  if (!EDITABLE.includes(current.status)) fail("status", "notAllowed", `An application can't be submitted from ${current.status}`);
  const message = checkMessage(options.message);
  const householdMembers = await listApplicationHouseholdMembers(tx, id);
  const { values, type } = await validate(tx, clubId, { ...current, householdMembers } as ApplicationInput, true, current.answers);
  // The main applicant's term and each household member's, priced by their rule on the same date.
  const now = new Date();
  let { priceCents } = await termForClub(tx, clubId, type, now);
  if (householdMembers.length > 0) {
    const rules = await listHouseholdRules(tx, type.id);
    for (const member of householdMembers) {
      const rule = rules.find((r) => r.id === member.householdRuleId)!;
      priceCents += (await termForClub(tx, clubId, { ...type, priceCents: rule.priceCents }, now)).priceCents;
    }
  }
  await tx
    .update(application)
    .set({ answers: values.answers, priceCents, status: "submitted", submittedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  await recordEvent(tx, actor, id, { from: current.status, to: "submitted", message, fromApplicant: options.fromApplicant ?? true });
}

/** Moves an application along the transition table, with an optional message (required for needs_information and rejected). */
export async function changeApplicationStatus(
  tx: ClubTransaction,
  actor: string,
  id: string,
  to: ApplicationStatus,
  options: { message?: string; fromApplicant?: boolean } = {},
): Promise<void> {
  const clubId = await currentClub(tx);
  const current = await findForChange(tx, clubId, id);
  if (!TRANSITIONS[current.status].includes(to)) fail("status", "notAllowed", `An application can't move from ${current.status} to ${to}`);
  const message = checkMessage(options.message);
  if (NEEDS_MESSAGE.includes(to) && !message) fail("message", "required", "Say why in a message");
  const decided = to === "approved" || to === "rejected";
  await tx
    .update(application)
    .set({ status: to, updatedAt: sql`now()`, ...(decided ? { decidedAt: sql`now()` } : {}) })
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  await recordEvent(tx, actor, id, { from: current.status, to, message, fromApplicant: options.fromApplicant ?? false });
}

/** Adds a message from the applicant or the club without changing the status. Returns the event ID. */
export async function addApplicationMessage(
  tx: ClubTransaction,
  actor: string,
  id: string,
  options: { message: string; fromApplicant: boolean },
): Promise<string> {
  const clubId = await currentClub(tx);
  await findForChange(tx, clubId, id);
  const message = checkMessage(options.message);
  if (!message) fail("message", "required", "A message is required");
  return recordEvent(tx, actor, id, { from: null, to: null, message, fromApplicant: options.fromApplicant });
}

/** One of the club's applications, or null. */
export async function getApplication(tx: ClubTransaction, id: string): Promise<Application | null> {
  if (!UUID.test(id)) return null;
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(application)
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  return found ?? null;
}

/** The club's applications, newest first, optionally in one status. */
export async function listApplications(tx: ClubTransaction, options: { status?: ApplicationStatus } = {}): Promise<Application[]> {
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(application)
    .where(and(eq(application.clubId, clubId), options.status ? eq(application.status, options.status) : undefined))
    .orderBy(desc(application.createdAt), asc(application.id));
}

/** An application's status changes and messages, oldest first. */
export async function applicationHistory(tx: ClubTransaction, id: string): Promise<ApplicationEvent[]> {
  if (!UUID.test(id)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(applicationEvent)
    .where(and(eq(applicationEvent.clubId, clubId), eq(applicationEvent.applicationId, id)))
    .orderBy(asc(applicationEvent.createdAt), asc(applicationEvent.id));
}
