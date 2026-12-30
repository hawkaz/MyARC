import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { youthMembershipOn } from "@/lib/membership/youth";
import { can } from "@/lib/permissions";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "../../admin.module.css";
import { YouthForm } from "./YouthForm";

export const dynamic = "force-dynamic";

const path = "/admin/membership/youth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("youthSettings");
  return { title: t("title") };
}

// Whether the club accepts members under 13 with parental consent (P1-20); only for people with membership.manage.
export default async function YouthSettingsPage() {
  const { clubId, person } = await viewer();
  const enabled = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? youthMembershipOn(tx) : null));
  if (enabled === null) notFound();
  const t = await getTranslations("youthSettings");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.section}>
        <p className="ma-muted">{t("intro")}</p>
        <p className="ma-muted">{t("law")}</p>
        <YouthForm enabled={enabled} />
      </div>
    </SignedInShell>
  );
}
