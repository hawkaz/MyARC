import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { readRenewalSettings } from "@/lib/membership/renewal-settings";
import { can } from "@/lib/permissions";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "../../admin.module.css";
import { RenewalsForm } from "./RenewalsForm";

export const dynamic = "force-dynamic";

const path = "/admin/membership/renewals";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("renewalSettings");
  return { title: t("title") };
}

// The club's reminder days, grace period and lapse notice text (P1-11); only for people with membership.manage.
export default async function RenewalSettingsPage() {
  const { clubId, person } = await viewer();
  const settings = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? readRenewalSettings(tx, clubId) : null));
  if (!settings) notFound();
  const t = await getTranslations("renewalSettings");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.section}>
        <p className="ma-muted">{t("intro")}</p>
        <RenewalsForm values={{ reminderDays: settings.reminderDays.join(", "), graceDays: String(settings.graceDays), lapseNotice: settings.lapseNotice }} />
      </div>
    </SignedInShell>
  );
}
