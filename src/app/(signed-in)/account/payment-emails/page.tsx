import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PAYMENT_NOTICE_MODES, withClub } from "@/db";
import { isModuleOn } from "@/lib/modules";
import { getPaymentNoticeChoice } from "@/lib/payments/notify";
import { currentHolders } from "@/lib/positions";
import { readSetting } from "@/lib/settings";
import { Alert, RadioGroup } from "@/ui";
import { SaveResult } from "../../admin/SaveResult";
import styles from "../../admin/admin.module.css";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { savePaymentEmailsForm } from "./actions";
import { SaveButton } from "./SaveButton";

export const dynamic = "force-dynamic";

const path = "/account/payment-emails";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paymentEmails");
  return { title: t("title") };
}

// How a person hears about payments (P1-10, docs/specs/payment-notifications.md): an email per payment or a daily summary.
// Every signed-in person can choose, so a choice made before taking office is ready when they do.
export default async function PaymentEmailsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "finance"))) return null;
    const chosen = new Set((await readSetting(tx, clubId, "payments.noticePositions")).map((name) => name.trim().toLowerCase()));
    const held = (await currentHolders(tx)).filter((h) => h.personId === person.id && chosen.has(h.positionName.trim().toLowerCase())).map((h) => h.positionName);
    return { mode: await getPaymentNoticeChoice(tx, person.id), held };
  });
  if (!found) notFound();
  const { saved, error } = await searchParams;
  const t = await getTranslations("paymentEmails");
  const hasEmail = Boolean(person.email);
  const words = { each: { label: t("each"), details: t("eachDetails") }, daily: { label: t("daily"), details: t("dailyDetails") } };

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        {(saved === "each" || saved === "daily") && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              {saved === "each" ? t("savedEach") : t("savedDaily")}
            </Alert>
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={t("error")}>
              {t("failed")}
            </Alert>
          </SaveResult>
        )}
        <p>{found.held.length ? t("intro", { positions: found.held.join(", ") }) : t("notRecipient")}</p>
        {!hasEmail && (
          <Alert tone="warning" title={t("noEmailTitle")}>
            {t("noEmail")}
          </Alert>
        )}
        <form action={savePaymentEmailsForm} className={styles.form}>
          <RadioGroup
            name="mode"
            label={t("label")}
            defaultValue={found.mode}
            options={PAYMENT_NOTICE_MODES.map((mode) => ({ id: mode, label: words[mode].label, details: words[mode].details }))}
          />
          <div>
            <SaveButton saving={t("saving")}>{t("save")}</SaveButton>
          </div>
        </form>
      </section>
    </SignedInShell>
  );
}
