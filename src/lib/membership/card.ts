// Membership cards (P1-16, docs/specs/membership-cards.md): what a card shows and who may get it,
// built from stored records. Relative imports only: the worker makes card PDFs with plain Node.
import { sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import type { ClubTransaction } from "../../db/index.ts";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { isModuleOn } from "../modules/state.ts";
import { can } from "../permissions/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub } from "./households.ts";

export type MembershipCard = {
  personId: string;
  name: string;
  callSign: string | null;
  typeName: string;
  /** The term's end date (YYYY-MM-DD); null for a term without one. */
  expiresOn: string | null;
  grace: boolean;
  clubName: string;
  clubCallSign: string;
};

// Not named t: the message key check reads only translators made with useTranslations or getTranslations.
const translate = createTranslator({ locale: defaultLocale, messages, namespace: "membershipCard" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The person's card: their name and call sign, and their current term that expires last (one without
 * an end date counts as last), then by type name. Null without a current term or for no one in the club.
 */
export async function membershipCard(tx: ClubTransaction, personId: string): Promise<MembershipCard | null> {
  if (!UUID.test(personId)) return null;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<Omit<MembershipCard, "clubCallSign">>(sql`
    select p.id as "personId", p.name, mr.call_sign as "callSign", mt.name as "typeName",
      t.end_date::text as "expiresOn", t.status = 'grace' as grace, c.name as "clubName"
    from person p
    join club c on c.id = p.club_id
    join membership_term t on t.club_id = p.club_id and t.person_id = p.id and t.status in ('active', 'grace')
    join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
    left join member_record mr on mr.club_id = p.club_id and mr.person_id = p.id
    where p.club_id = ${clubId} and p.id = ${personId}
    order by t.end_date desc nulls first, mt.name, t.id
    limit 1`);
  const card = rows[0];
  return card ? { ...card, clubCallSign: await readSetting(tx, clubId, "club.callSign") } : null;
}

/** The card's lines in reading order after its heading, each "label: value", as the page shows them. */
export function cardLines(card: MembershipCard): { label: string; value: string }[] {
  const date = card.expiresOn
    ? new Intl.DateTimeFormat(defaultLocale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${card.expiresOn}T00:00:00Z`))
    : translate("noExpiry");
  return [
    { label: translate("callSign"), value: card.callSign ?? translate("none") },
    { label: translate("type"), value: card.typeName },
    { label: translate("expires"), value: card.grace ? translate("grace", { date }) : date },
  ];
}

/** The card's heading: the club's name, and its call sign when it has one. */
export const cardHeading = (card: MembershipCard) =>
  card.clubCallSign ? translate("heading", { clubName: card.clubName, callSign: card.clubCallSign }) : card.clubName;

/** Whether the requester may get the person's card: their own, or anyone's with membership.manage, and only while the person has one. */
export async function mayGetCard(tx: ClubTransaction, requesterId: string, personId: string): Promise<boolean> {
  if (!UUID.test(requesterId) || !UUID.test(personId) || !(await isModuleOn(tx, "membership"))) return false;
  if (requesterId !== personId && !(await can(tx, requesterId, "membership.manage"))) return false;
  // The requester must be in the club too: can() is false for a stranger, and so is this for oneself.
  return (await membershipCard(tx, personId)) !== null;
}
