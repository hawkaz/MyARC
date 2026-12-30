import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatMoney } from "@/lib/format";
import { joinFormToken, listApplicationFields, listHouseholdRules, listMembershipTypes, termForClub, type MembershipType } from "@/lib/membership";
import { youthMembershipOn } from "@/lib/membership/youth";
import { isModuleOn } from "@/lib/modules";
import { Alert } from "@/ui";
import { clubBranding, PublicPage } from "../../PublicPage";
import { JoinForm, type JoinType } from "./JoinForm";
import { YouthGate } from "./YouthGate";
import styles from "./join.module.css";

// Reads the club's types and questions on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("join");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("myarc") }) };
}

// The public application form (P1-03, docs/specs/join-form.md).
export default async function JoinPage() {
  const t = await getTranslations("join");
  const tTypes = await getTranslations("membershipTypes");
  const branding = await clubBranding();
  const term = (type: MembershipType) => {
    if (type.termMonths === null) return tTypes("neverExpires");
    if (type.renewalModel === "anniversary") return tTypes("termAnniversary", { months: type.termMonths });
    const years = type.termMonths / 12;
    return type.renewalModel === "calendar_year" ? tTypes("termCalendar", { years }) : tTypes("termFiscal", { years });
  };
  const offered: JoinType[] = branding
    ? await withClub(branding.clubId, async (tx) => {
        if (!(await isModuleOn(tx, "membership"))) return [];
        const list = await listMembershipTypes(tx);
        // What each costs if the application is sent today: the type's term rules, prorated as it is.
        const today = new Date();
        const dueToday = async (type: MembershipType, priceCents: number) => (await termForClub(tx, branding.clubId, { ...type, priceCents }, today)).priceCents;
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
      })
    : [];
  // With youth membership on, the form starts with the date of birth (docs/specs/youth-consent.md).
  const youth = branding ? await withClub(branding.clubId, (tx) => youthMembershipOn(tx)) : false;
  const Form = youth ? YouthGate : JoinForm;
  return (
    <PublicPage branding={branding}>
      {offered.length ? (
        <Form types={offered} token={joinFormToken()} clubName={branding?.name ?? ""} />
      ) : (
        <div className={styles.form}>
          <h1 className="ma-title-1">{t("title")}</h1>
          <Alert tone="info" title={t("closed")} />
        </div>
      )}
    </PublicPage>
  );
}
