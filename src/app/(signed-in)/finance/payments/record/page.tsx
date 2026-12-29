import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { clubDate } from "@/lib/membership/rules";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import { loadPurposes } from "./load";
import { RecordForm } from "./RecordForm";
import styles from "./record.module.css";

export const dynamic = "force-dynamic";

const path = "/finance/payments/record";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("manualPayment");
  return { title: t("title") };
}

// Records a Zelle, cash or check payment (P1-08, docs/specs/manual-payments.md); only for people with finance.post.
export default async function RecordPaymentPage() {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) =>
    (await can(tx, person.id, "finance.post")) ? { purposes: await loadPurposes(tx, clubId), today: clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone")) } : null,
  );
  if (!found) notFound();
  const t = await getTranslations("manualPayment");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <p className={`ma-muted ${styles.intro}`}>{t("intro")}</p>
      <RecordForm purposes={found.purposes} firstKey={randomUUID()} today={found.today} />
    </SignedInShell>
  );
}
