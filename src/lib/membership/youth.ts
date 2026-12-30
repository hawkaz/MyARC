// Youth members and parental consent (P1-20, docs/specs/youth-consent.md). Before consent, a
// request holds only the child's date of birth, to decide the age, and the guardian's contact
// details, to ask for consent (16 CFR 312.5(c)(1)); the link follows the renewal link pattern. Relative
// imports only: the worker deletes expired requests.
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { readSetting, writeSetting } from "../settings/index.ts";
import { currentClub } from "./households.ts";
import { hashLinkToken, LINK_TOKEN, newLinkToken } from "./link-token.ts";
import { clubDate } from "./rules.ts";

/** COPPA's age: consent is needed under this. */
export const CONSENT_AGE = 13;
/** Days a guardian has to give consent. */
export const CONSENT_REQUEST_DAYS = 7;
/** Days after consent to send the application. */
export const CONSENT_APPLY_DAYS = 30;
const OLDEST_YEARS = 120;
const MAX_NAME = 200;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** A refused consent request: the field and a code the form turns into text, as ApplicationError has. */
export class ConsentError extends Error {
  override name = "ConsentError";
  // Plain fields, not parameter properties: the worker runs this file with Node's type stripping.
  readonly field: "dateOfBirth" | "guardianName" | "guardianEmail";
  readonly code: string;
  constructor(field: ConsentError["field"], code: string, message: string) {
    super(message);
    this.field = field;
    this.code = code;
  }
}

const leap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The date `years` after a YYYY-MM-DD date; 29 February moves to 1 March in a common year. */
function yearsAfter(date: string, years: number): string {
  const [, y, m, d] = DATE.exec(date)!.map(Number) as [number, number, number, number];
  const year = y + years;
  if (m === 2 && d === 29 && !leap(year)) return `${pad(year, 4)}-03-01`;
  return `${pad(year, 4)}-${pad(m)}-${pad(d)}`;
}

/** True until the 13th birthday. Both dates are YYYY-MM-DD; the comparison is as text. */
export function isUnder13(dateOfBirth: string, today: string): boolean {
  return today < yearsAfter(dateOfBirth, CONSENT_AGE);
}

/** A real date of birth, not after today nor more than 120 years ago, or ConsentError on dateOfBirth. */
export function parseDateOfBirth(text: unknown, today: string): string {
  const value = typeof text === "string" ? text.trim() : "";
  if (!value) throw new ConsentError("dateOfBirth", "required", "A date of birth is required");
  const parts = DATE.exec(value);
  const real = parts && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  if (!real) throw new ConsentError("dateOfBirth", "notDate", "Not a date");
  if (value > today) throw new ConsentError("dateOfBirth", "future", "The date of birth is after today");
  if (yearsAfter(value, OLDEST_YEARS) < today) throw new ConsentError("dateOfBirth", "tooOld", "The date of birth is too long ago");
  return value;
}

/** Whether the club accepts members under 13 (the `membership.youth` setting). */
export async function youthMembershipOn(tx: ClubTransaction): Promise<boolean> {
  return readSetting(tx, await currentClub(tx), "membership.youth");
}

/** Switches youth membership on or off, writing (and auditing) only a change. */
export async function saveYouthMembership(tx: ClubTransaction, actor: string, on: boolean): Promise<void> {
  const clubId = await currentClub(tx);
  if ((await readSetting(tx, clubId, "membership.youth")) !== on) await writeSetting(tx, clubId, "membership.youth", on, actor);
}

/** The club's date at now, in its time zone. */
export async function clubToday(tx: ClubTransaction, now: Date = new Date()): Promise<string> {
  return clubDate(now, await readSetting(tx, await currentClub(tx), "club.timeZone"));
}

export type ConsentRequestInput = { dateOfBirth: unknown; guardianName: unknown; guardianEmail: unknown };
export type ConsentRequest = {
  id: string;
  dateOfBirth: string;
  guardianName: string;
  guardianEmail: string;
  expiresAt: Date;
  consentedAt: Date | null;
};

/**
 * Stores a consent request for an applicant under 13, working for 7 days, and returns its ID and
 * token; only the token's hash is kept. Throws ConsentError, storing nothing, on bad input.
 */
export async function createConsentRequest(tx: ClubTransaction, input: ConsentRequestInput, now: Date = new Date()): Promise<{ id: string; token: string }> {
  const today = await clubToday(tx, now);
  const dateOfBirth = parseDateOfBirth(input.dateOfBirth, today);
  if (!isUnder13(dateOfBirth, today)) throw new ConsentError("dateOfBirth", "notUnder13", "Consent is only asked for applicants under 13");
  const guardianName = typeof input.guardianName === "string" ? input.guardianName.trim() : "";
  if (!guardianName) throw new ConsentError("guardianName", "required", "The guardian's name is required");
  if (guardianName.length > MAX_NAME) throw new ConsentError("guardianName", "tooLong", "The name is longer than 200 characters");
  const guardianEmail = typeof input.guardianEmail === "string" ? input.guardianEmail.trim() : "";
  if (!guardianEmail) throw new ConsentError("guardianEmail", "required", "The guardian's email address is required");
  if (guardianEmail.length > MAX_EMAIL || !EMAIL.test(guardianEmail)) throw new ConsentError("guardianEmail", "invalid", "Not an email address");
  const token = newLinkToken();
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into youth_consent (date_of_birth, guardian_name, guardian_email, token_hash, expires_at)
    values (${dateOfBirth}::date, ${guardianName}, ${guardianEmail}, ${hashLinkToken(token)}, ${new Date(now.getTime() + CONSENT_REQUEST_DAYS * DAY_MS).toISOString()}::timestamptz)
    returning id`);
  const id = rows[0]!.id;
  // No personal data in the audit log: the request holds it, and is deleted if consent never comes.
  await recordAudit(tx, { actor: "applicant", action: "youthConsent.request", targetType: "youthConsent", targetId: id, before: null, after: null });
  return { id, token };
}

/**
 * The request a token opens, or null for anything that isn't a working link: no matching hash in
 * the club, past its expiry, or used by an application. Every refusal looks the same.
 */
export async function findConsentRequest(tx: ClubTransaction, token: unknown, now: Date = new Date()): Promise<ConsentRequest | null> {
  if (typeof token !== "string" || !LINK_TOKEN.test(token)) return null;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<{ id: string; dateOfBirth: string; guardianName: string; guardianEmail: string; expiresAt: string; consentedAt: string | null }>(sql`
    select id, date_of_birth::text as "dateOfBirth", guardian_name as "guardianName", guardian_email as "guardianEmail",
      expires_at as "expiresAt", consented_at as "consentedAt"
    from youth_consent
    where club_id = ${clubId} and token_hash = ${hashLinkToken(token)} and used_at is null and expires_at > ${now.toISOString()}::timestamptz`);
  const row = rows[0];
  if (!row) return null;
  return { ...row, expiresAt: new Date(row.expiresAt), consentedAt: row.consentedAt === null ? null : new Date(row.consentedAt) };
}

/**
 * Records the guardian's consent on a working link and gives 30 days from now to send the
 * application. Null for a link that doesn't work; a link already consented to is returned unchanged.
 */
export async function giveConsent(tx: ClubTransaction, token: unknown, now: Date = new Date()): Promise<ConsentRequest | null> {
  const found = await findConsentRequest(tx, token, now);
  if (!found || found.consentedAt) return found;
  const expiresAt = new Date(now.getTime() + CONSENT_APPLY_DAYS * DAY_MS);
  const { rows } = await tx.execute(sql`
    update youth_consent set consented_at = ${now.toISOString()}::timestamptz, expires_at = ${expiresAt.toISOString()}::timestamptz
    where club_id = ${await currentClub(tx)} and id = ${found.id} and consented_at is null returning id`);
  // Another press got there first: that one is recorded and audited.
  if (!rows.length) return findConsentRequest(tx, token, now);
  await recordAudit(tx, { actor: "guardian", action: "youthConsent.give", targetType: "youthConsent", targetId: found.id, before: null, after: null });
  return { ...found, consentedAt: now, expiresAt };
}

/**
 * Deletes the requests past their expiry that no application holds, with the child's date of
 * birth and the guardian's details (16 CFR 312.5(c)(1)). Returns how many went.
 */
export async function deleteExpiredConsentRequests(tx: ClubTransaction, now: Date = new Date()): Promise<number> {
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute(sql`
    delete from youth_consent c where c.club_id = ${clubId} and c.expires_at <= ${now.toISOString()}::timestamptz
      and not exists (select 1 from application a where a.club_id = c.club_id and a.youth_consent_id = c.id)
    returning c.id`);
  const count = rows.length;
  if (count > 0) await recordAudit(tx, { actor: "system", action: "youthConsent.expire", targetType: "youthConsent", targetId: "expired", before: null, after: { count } });
  return count;
}
