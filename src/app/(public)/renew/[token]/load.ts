import { sql } from "drizzle-orm";
import { withClub } from "@/db";
import { clubDate } from "@/lib/membership";
import { findRenewalLink, renewalLinkUsedRecently } from "@/lib/membership/renewal-links";
import { renewalDue } from "@/lib/membership/renewals";
import { checkoutProviders } from "@/lib/payments";
import { readSetting } from "@/lib/settings";

export type RenewalPage =
  | { state: "open"; name: string; typeName: string; endDate: string; inGrace: boolean; dueCents: number; providers: string[]; manualInstructions: string }
  | { state: "paid" }
  | { state: "refused" };

/**
 * What the renewal page shows for a token (docs/specs/renewal-links.md): only the one term a
 * working link names, nothing else about the member. Straight back from checkout, a link used
 * up within the hour says the renewal is paid; any other link that doesn't work is refused alike.
 */
export async function loadRenewal(clubId: string, token: string, back: boolean): Promise<RenewalPage> {
  return withClub(clubId, async (tx) => {
    const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
    const link = await findRenewalLink(tx, token, today);
    if (!link) return back && (await renewalLinkUsedRecently(tx, token)) ? { state: "paid" } : { state: "refused" };
    const { rows } = await tx.execute<{ name: string; type: string }>(sql`
      select p.name, y.name as type from person p, membership_type y
      where p.club_id = ${clubId} and p.id = ${link.personId} and y.club_id = ${clubId} and y.id = ${link.membershipTypeId}`);
    let dueCents = 0;
    try {
      ({ dueCents } = await renewalDue(tx, link));
    } catch {
      // A retired type renews nothing: the page offers no way to pay and says to contact the club.
    }
    const providers = dueCents > 0 ? await checkoutProviders(tx, clubId) : [];
    const manualInstructions = dueCents > 0 ? (await readSetting(tx, clubId, "payments.manualInstructions")).trim() : "";
    return {
      state: "open",
      name: rows[0]?.name ?? "",
      typeName: rows[0]?.type ?? "",
      endDate: link.endDate,
      inGrace: link.status === "grace",
      dueCents,
      providers,
      manualInstructions,
    };
  });
}
