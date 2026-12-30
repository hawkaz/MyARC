// Asking a guardian for consent from the join form (P1-20, docs/specs/youth-consent.md, part 3):
// the request is stored, then the guardian gets the direct notice with the link. Without email set
// up nothing can be asked, so nothing is kept.
import { sql } from "drizzle-orm";
import { withClub } from "@/db";
import { EmailNotConfiguredError, sendEmail } from "@/lib/email";
import { isModuleOn } from "@/lib/modules";
import { getSetting, readSetting } from "@/lib/settings";
import { ApplicationError } from "./applications.ts";
import { CONSENT_APPLY_DAYS, CONSENT_REQUEST_DAYS, createConsentRequest, findConsentRequest, giveConsent, youthMembershipOn, type ConsentRequest, type ConsentRequestInput } from "./youth.ts";

/** The address of a consent link, on the club's address. */
export async function consentUrl(clubId: string, token: string): Promise<string> {
  return new URL(`/join/consent/${token}`, await getSetting(clubId, "club.address")).toString();
}

/** How a guardian reaches the club: the address its email comes from, else its web address. */
export async function clubContact(clubId: string): Promise<string> {
  return (await getSetting(clubId, "email.from")).address || (await getSetting(clubId, "club.address"));
}

/**
 * Stores a consent request for an applicant under 13 and emails the guardian the link. `emailed`
 * false means the club has no email set up: the request is deleted again, so nothing is kept.
 * Throws ConsentError on bad input and ApplicationError (club:closed) with the membership module
 * or youth membership off.
 */
export async function askGuardianConsent(clubId: string, input: ConsentRequestInput): Promise<{ emailed: boolean }> {
  const made = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership")) || !(await youthMembershipOn(tx))) throw new ApplicationError("club", "closed", "The club isn't taking applications for members under 13 online");
    const request = await createConsentRequest(tx, input);
    const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
    return { ...request, clubName: rows[0]?.name ?? "" };
  });
  const guardianName = String(input.guardianName).trim();
  try {
    await sendEmail(clubId, {
      to: String(input.guardianEmail).trim(),
      template: "youthConsentRequest",
      values: { clubName: made.clubName, guardianName, consentUrl: await consentUrl(clubId, made.token), days: String(CONSENT_REQUEST_DAYS), contact: await clubContact(clubId) },
    });
    return { emailed: true };
  } catch (error) {
    if (!(error instanceof EmailNotConfiguredError)) throw error;
    await withClub(clubId, (tx) => tx.execute(sql`delete from youth_consent where club_id = ${clubId} and id = ${made.id}`));
    return { emailed: false };
  }
}

/** The request a consent link opens, or null: a link that doesn't work, or youth membership or the membership module off. */
export async function openConsent(clubId: string, token: unknown): Promise<ConsentRequest | null> {
  return withClub(clubId, async (tx) => ((await isModuleOn(tx, "membership")) && (await youthMembershipOn(tx)) ? findConsentRequest(tx, token) : null));
}

/**
 * Records the guardian's consent from the link and, the first time, emails them a confirmation
 * that says how to withdraw it: the "email plus" step (16 CFR 312.5(b)(2)). Null for a link that
 * doesn't work. "noEmail", recording nothing, when the club has no email set up, since consent
 * without the confirmation isn't the method this follows.
 */
export async function confirmConsent(clubId: string, token: unknown): Promise<ConsentRequest | null | "noEmail"> {
  const result = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership")) || !(await youthMembershipOn(tx))) return null;
    const found = await findConsentRequest(tx, token);
    if (!found) return null;
    if ((await readSetting(tx, clubId, "email.transport")) === "none") return "noEmail" as const;
    // One press at a time: a second waits here, then finds consent already given and sends nothing.
    await tx.execute(sql`select id from youth_consent where club_id = ${clubId} and id = ${found.id} for update`);
    const before = await findConsentRequest(tx, token);
    const given = before && (await giveConsent(tx, token));
    const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
    return given ? { given, first: !before.consentedAt, clubName: rows[0]?.name ?? "" } : null;
  });
  if (!result || result === "noEmail") return result;
  if (result.first) {
    try {
      await sendEmail(clubId, {
        to: result.given.guardianEmail,
        template: "youthConsentGiven",
        values: { clubName: result.clubName, guardianName: result.given.guardianName, consentUrl: await consentUrl(clubId, String(token)), days: String(CONSENT_APPLY_DAYS), contact: await clubContact(clubId) },
      });
    } catch (error) {
      // Email was switched off since the check above: consent stands, as the guardian gave it.
      if (!(error instanceof EmailNotConfiguredError)) throw error;
    }
  }
  return result.given;
}
