"use server";
import { installedClubId } from "@/lib/install";
import { confirmConsent } from "@/lib/membership/youth-request";

export type ConsentResult = { ok: true } | { ok: false; code: "notFound" | "noEmail" };

/** Records a guardian's consent from their link (docs/specs/youth-consent.md, part 4). */
export async function giveConsentFromLink(token: string, confirmed: boolean): Promise<ConsentResult> {
  const clubId = await installedClubId();
  // The checkbox is checked in the browser too; a request without it records nothing.
  if (!clubId || confirmed !== true) return { ok: false, code: "notFound" };
  const result = await confirmConsent(clubId, token);
  return result === "noEmail" ? { ok: false, code: "noEmail" } : result ? { ok: true } : { ok: false, code: "notFound" };
}
