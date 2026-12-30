import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatMoney } from "@/lib/format";
import { listApplicationFields, listHouseholdRules, listMembershipTypes, termForClub, type MembershipType } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import type { JoinType } from "./JoinForm";

/** The club's offered membership types as the join form shows them; none with the membership module off. */
export async function offeredTypes(clubId: string): Promise<JoinType[]> {
  const t = await getTranslations("join");
  const tTypes = await getTranslations("membershipTypes");
  const term = (type: MembershipType) => {
    if (type.termMonths === null) return tTypes("neverExpires");
    if (type.renewalModel === "anniversary") return tTypes("termAnniversary", { months: type.termMonths });
    const years = type.termMonths / 12;
    return type.renewalModel === "calendar_year" ? tTypes("termCalendar", { years }) : tTypes("termFiscal", { years });
  };
  return withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return [];
    const list = await listMembershipTypes(tx);
    // What each costs if the application is sent today: the type's term rules, prorated as it is.
    const today = new Date();
    const dueToday = async (type: MembershipType, priceCents: number) => (await termForClub(tx, clubId, { ...type, priceCents }, today)).priceCents;
    const money = (cents: number) => (cents === 0 ? tTypes("free") : formatMoney(cents));
    return Promise.all(
      list.map(async (type) => ({
        id: type.id,
        name: type.name,
        details: [
          t("typeDetails", { price: type.priceCents === 0 ? tTypes("free") : formatMoney(type.priceCents), term: term(type) }),
          type.eligibilityNotes && t("typeEligibility", { notes: type.eligibilityNotes }),
        ]
          .filter(Boolean)
          .join(" "),
        fields: (await listApplicationFields(tx, type.id)).map(({ id, label, helpText, kind, choices, required }) => ({ id, label, helpText, kind, choices, required })),
        dueCents: await dueToday(type, type.priceCents),
        householdKinds: type.householdAllowed
          ? await Promise.all(
              (await listHouseholdRules(tx, type.id)).map(async (rule) => {
                const dueCents = await dueToday(type, rule.priceCents);
                return {
                  id: rule.id,
                  name: rule.name,
                  maxMembers: rule.maxMembers,
                  dueCents,
                  details: t("householdKindDetails", { price: money(dueCents), max: rule.maxMembers, votes: rule.votes ? t("householdVotes") : t("householdNoVote") }),
                };
              }),
            )
          : [],
      })),
    );
  });
}
