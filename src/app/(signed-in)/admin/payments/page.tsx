import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatCalendarDate } from "@/lib/format";
import { feeGuidance, readNoticePositions, readPaymentSettings } from "@/lib/payments/settings";
import { can } from "@/lib/permissions";
import { StatusBadge } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import own from "./payments.module.css";
import { InstructionsForm } from "./InstructionsForm";
import { NoticePositionsForm } from "./NoticePositionsForm";
import { providerWords } from "./text";

export const dynamic = "force-dynamic";

const path = "/admin/payments";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paymentSettings");
  return { title: t("title") };
}

// The club's payment processors with whether each is connected, and the fee notes (P1-06); only for people with finance.post.
// Each processor's keys, webhook address and test are on its own page, so every page has one primary action.
export default async function PaymentSettingsPage() {
  const { clubId, person } = await viewer();
  const settings = await withClub(clubId, async (tx) =>
    (await can(tx, person.id, "finance.post")) ? { ...(await readPaymentSettings(tx, clubId)), noticePositions: await readNoticePositions(tx, clubId) } : null,
  );
  if (!settings) notFound();
  const t = await getTranslations("paymentSettings");
  const locale = await getLocale();
  const textOf = providerWords(t);
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.sections}>
        <p className={`ma-muted ${own.intro}`}>{t("intro")}</p>
        <section className={styles.section} aria-labelledby="processors-title">
          <h2 id="processors-title" className="ma-title-2">
            {t("processorsTitle")}
          </h2>
          <ul className={`${styles.list} ${own.wrap}`}>
            {settings.providers.map((provider) => (
              <li key={provider.name}>
                <Link className={`ma-link ${own.target}`} href={`${path}/${provider.name}`}>
                  {provider.connected ? t("change", { provider: textOf(provider.name).name }) : t("setUp", { provider: textOf(provider.name).name })}
                </Link>
                <StatusBadge tone={provider.connected ? "success" : "warning"}>{provider.connected ? t("connected") : t("notConnected")}</StatusBadge>
              </li>
            ))}
          </ul>
        </section>
        <section className={styles.section} aria-labelledby="manual-title">
          <h2 id="manual-title" className="ma-title-2">
            {t("manualTitle")}
          </h2>
          <p className={`ma-muted ${own.intro}`}>{t("manualIntro")}</p>
          <InstructionsForm saved={settings.manualInstructions} />
        </section>
        <section className={styles.section} aria-labelledby="notice-title">
          <h2 id="notice-title" className="ma-title-2">
            {t("noticeTitle")}
          </h2>
          <p className={`ma-muted ${own.intro}`}>{t("noticeIntro")}</p>
          <NoticePositionsForm positions={settings.noticePositions} />
        </section>
        <section className={styles.section} aria-labelledby="fees-title">
          <h2 id="fees-title" className="ma-title-2">
            {t("feesTitle")}
          </h2>
          <p className="ma-muted">{t("feesIntro")}</p>
          {feeGuidance.map((entry) => (
            <div key={entry.provider} className={own.fee}>
              <h3 className="ma-title-3">{t("feeHeading", { provider: textOf(entry.provider).name })}</h3>
              <p>{textOf(entry.provider).fee}</p>
              <p>
                <a className="ma-link" href={entry.source} rel="noopener noreferrer">
                  {textOf(entry.provider).feeLink}
                </a>
              </p>
              <p className="ma-muted">{t("feeDate", { date: formatCalendarDate(entry.date, { locale }) })}</p>
            </div>
          ))}
        </section>
      </div>
    </SignedInShell>
  );
}
