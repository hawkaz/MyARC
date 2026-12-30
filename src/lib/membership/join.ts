// The public application form's server side (P1-03, docs/specs/join-form.md): call sign lookup
// from the FCC license table, spam protection that asks no puzzle (P0-07), and submitting an
// application with its confirmation email.
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { fccLicense, withClub, type ClubTransaction } from "@/db";
import { isModuleOn } from "@/lib/modules";
import { deriveKey } from "@/lib/secrets";
import { ApplicationError, createApplication, submitApplication, type ApplicationInput } from "./applications.ts";
import { routeApplication } from "./approvals.ts";
import { notifyApplicant } from "./notify.ts";
import { clubToday, ConsentError, findConsentRequest, isUnder13, parseDateOfBirth, youthMembershipOn } from "./youth.ts";

const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;
// The FCC's operator class codes, by the names the form shows (and licenseClassCode reads back).
const CLASS_NAMES: Record<string, string> = {
  T: "Technician",
  G: "General",
  E: "Amateur Extra",
  A: "Advanced",
  N: "Novice",
  P: "Technician Plus",
};

export type CallSignLookup =
  | { found: true; callSign: string; name: string; licenseClass: string | null; expiresOn: string | null }
  | { found: false };

/** The license on file for a call sign, active or not, or not found. */
export async function lookupCallSign(tx: ClubTransaction, text: string): Promise<CallSignLookup> {
  const callSign = typeof text === "string" ? text.trim().toUpperCase() : "";
  if (!CALL_SIGN.test(callSign)) return { found: false };
  const [row] = await tx.select().from(fccLicense).where(eq(fccLicense.callSign, callSign));
  if (!row) return { found: false };
  const licenseClass = row.licenseClass ? (CLASS_NAMES[row.licenseClass] ?? null) : null;
  return { found: true, callSign, name: row.name, licenseClass, expiresOn: row.expiresOn };
}

/** A person takes longer than this to fill the form in; most bots don't. */
export const JOIN_MIN_FILL_MS = 3_000;
/** A form older than this must be loaded again. */
export const JOIN_TOKEN_MAX_AGE_MS = 24 * 3600_000;
/** Accepted applications per address per hour. */
export const JOIN_RATE_LIMIT = 5;
const RATE_WINDOW_MS = 3600_000;

const sign = (time: string) => createHmac("sha256", deriveKey("myarc:join-form")).update(time).digest("base64url");

/**
 * A token holding when the form was shown, signed so it can't be made up. A form whose token ran
 * out gets one dated JOIN_MIN_FILL_MS back, so the applicant can send it again at once.
 */
export function joinFormToken(shownAt = Date.now()): string {
  const time = String(shownAt);
  return `${time}.${sign(time)}`;
}

export type JoinSpamCheck = "ok" | "honeypot" | "tooFast" | "expired" | "rateLimited";

// Times of accepted applications per address, kept in memory as the sign-in rate limit is.
const accepted = new Map<string, number[]>();
// Addresses are forgeable, so the map is swept once it grows, and capped.
const SWEEP_AT = 1_000;
const MAX_ADDRESSES = 10_000;

/** Forgets every address's count (tests). */
export function resetJoinRateLimit(): void {
  accepted.clear();
}

function recentFor(ip: string, now: number): number[] {
  return (accepted.get(ip) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
}

/** Counts an accepted application towards its address's hourly limit. Call it once the application is stored. */
export function recordJoinAccepted(ip: string): void {
  const now = Date.now();
  if (accepted.size >= SWEEP_AT) {
    for (const [address, times] of accepted) if (times.every((at) => now - at >= RATE_WINDOW_MS)) accepted.delete(address);
  }
  // Maps keep insertion order: the first key is the address seen longest ago.
  while (accepted.size >= MAX_ADDRESSES && !accepted.has(ip)) accepted.delete(accepted.keys().next().value!);
  accepted.set(ip, [...recentFor(ip, now), now]);
}

/**
 * Checks a sent form without asking the visitor anything: the hidden field must be empty, the
 * token signed here and between 3 seconds and 24 hours old, and the address under its hourly
 * limit of accepted applications (counted by recordJoinAccepted).
 */
export function checkJoinSpam(form: { token: unknown; website: unknown; ip: string }): JoinSpamCheck {
  if (typeof form.website === "string" && form.website.trim() !== "") return "honeypot";
  const [time, mac] = typeof form.token === "string" ? form.token.split(".") : [];
  if (!time || !mac || !/^\d+$/.test(time)) return "expired";
  const expected = Buffer.from(sign(time));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "expired";
  const now = Date.now();
  const age = now - Number(time);
  if (age > JOIN_TOKEN_MAX_AGE_MS) return "expired";
  if (age < JOIN_MIN_FILL_MS) return "tooFast";
  return recentFor(form.ip, now).length >= JOIN_RATE_LIMIT ? "rateLimited" : "ok";
}

/**
 * Creates, submits and routes an application from the public form in one transaction, with the
 * license lookup note set from the FCC table, then emails the applicant the link to their status
 * page. `emailed` is false when the club has no email set up; the application is kept.
 */
export async function submitJoinApplication(clubId: string, input: ApplicationInput & { dateOfBirth?: unknown; consentToken?: unknown }): Promise<{ id: string; emailed: boolean }> {
  // The form offers the FCC's class names only; anything else is refused rather than stored.
  const fccClass = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    return !text || Object.values(CLASS_NAMES).includes(text);
  };
  if (!fccClass(input.licenseClass)) throw new ApplicationError("licenseClass", "unknown", "Not an FCC license class");
  const members = Array.isArray(input.householdMembers) ? input.householdMembers : [];
  members.forEach((member, index) => {
    if (!fccClass(member?.licenseClass)) throw new ApplicationError(`householdMembers.${index}.licenseClass`, "unknown", "Not an FCC license class");
  });
  const id = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) throw new ApplicationError("club", "closed", "The club isn't taking applications online");
    // With youth membership on, the date of birth screens out applicants under 13 without consent
    // (docs/specs/youth-consent.md). It isn't stored for anyone 13 or over.
    // An applicant under 13 applies from the guardian's consent link; the date of birth is the link's.
    let consentId: string | null = null;
    if (input.consentToken !== undefined && input.consentToken !== "") {
      const consent = (await youthMembershipOn(tx)) ? await findConsentRequest(tx, input.consentToken) : null;
      if (!consent?.consentedAt) throw new ApplicationError("consent", "notFound", "The consent link doesn't work");
      consentId = consent.id;
    } else if (await youthMembershipOn(tx)) {
      const today = await clubToday(tx);
      let dateOfBirth: string;
      try {
        dateOfBirth = parseDateOfBirth(input.dateOfBirth, today);
      } catch (error) {
        if (error instanceof ConsentError) throw new ApplicationError(error.field, error.code, error.message);
        throw error;
      }
      if (isUnder13(dateOfBirth, today)) throw new ApplicationError("dateOfBirth", "needsConsent", "An applicant under 13 needs a parent or guardian's consent first");
    }
    // The note to the approver comes from the FCC table, whatever the browser sent.
    const lookup = async (value: unknown) => {
      const callSign = typeof value === "string" ? value.trim() : "";
      return callSign ? ((await lookupCallSign(tx, callSign)).found ? ("found" as const) : ("not_found" as const)) : null;
    };
    const licenseLookup = await lookup(input.callSign);
    // Anything but a list goes on as sent, so createApplication refuses it (householdMembers:invalid).
    const householdMembers = Array.isArray(input.householdMembers)
      ? await Promise.all(members.map(async (member) => ({ ...member, licenseLookup: await lookup(member?.callSign) })))
      : input.householdMembers;
    const created = await createApplication(tx, "applicant", { ...input, licenseLookup, ...(householdMembers === undefined ? {} : { householdMembers }) }, { fromApplicant: true });
    if (consentId) {
      // Uses the link up; the unique key on application.youth_consent_id stops a second application with it.
      await tx.execute(sql`update youth_consent set used_at = now() where club_id = ${clubId} and id = ${consentId}`);
      await tx.execute(sql`update application set youth_consent_id = ${consentId} where club_id = ${clubId} and id = ${created}`);
    }
    await submitApplication(tx, "applicant", created, { fromApplicant: true });
    await routeApplication(tx, "applicant", created);
    return created;
  });
  return { id, emailed: await notifyApplicant(clubId, id, "received") };
}
