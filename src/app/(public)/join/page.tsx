import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { joinFormToken } from "@/lib/membership";
import { youthMembershipOn } from "@/lib/membership/youth";
import { Alert } from "@/ui";
import { clubBranding, PublicPage } from "../../PublicPage";
import { JoinForm } from "./JoinForm";
import { offeredTypes } from "./offered";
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
  const branding = await clubBranding();
  const offered = branding ? await offeredTypes(branding.clubId) : [];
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
