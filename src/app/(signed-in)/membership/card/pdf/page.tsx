import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDateTime } from "@/lib/format";
import type { JobSummary } from "@/lib/jobs";
import { CARD_PDF_HOURS, currentCardPdf } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { Refresh } from "../../../../Refresh";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "./pdf.module.css";

export const dynamic = "force-dynamic";

const PENDING = new Set(["created", "retry", "active"]);
// A pending job counts as slow after this long, so a stopped worker doesn't leave someone waiting forever.
const SLOW_MS = 2 * 60 * 1000;
const isSlow = (job: JobSummary) => Date.now() - job.createdAt.getTime() > SLOW_MS;
// My membership's menu item stays selected on this page.
const menuPath = "/membership/me";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("cardPdf");
  return { title: t("title") };
}

// The signed-in person's newest card PDF (docs/specs/membership-cards.md): none, waiting, failed or
// ready, naming whose card it is. Only their own job is found. Each state's alert is its own live
// region, so the change from waiting to ready is announced after a refresh.
export default async function CardPdfPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { clubId, person } = await viewer();
  const loaded = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return null;
    const current = await currentCardPdf(tx, clubId, person.id);
    return { job: current.job, name: current.name, personId: current.personId, ready: current.pdf !== null, timeZone: await readSetting(tx, clubId, "club.timeZone") };
  });
  if (!loaded) notFound();
  const { job, name, personId, ready, timeZone } = loaded;
  const notStarted = (await searchParams).error === "start";
  const t = await getTranslations("cardPdf");
  // Back to where the card was asked for: one's own card, or the member page the manager printed it from.
  const back =
    personId && name && personId !== person.id ? (
      <Link className="ma-link" href={`/membership/members/${personId}`}>
        {t("backToMember", { name })}
      </Link>
    ) : (
      <Link className="ma-link" href="/membership/me/card">
        {t("back")}
      </Link>
    );
  const pending = !notStarted && job !== undefined && PENDING.has(job.state);
  const slow = pending && isSlow(job);
  let state: ReactNode;
  // When queueing failed, only that is shown: an older PDF on offer would look like the new one.
  if (notStarted) state = <Alert tone="danger" title={t("notStarted")} action={back}>{t("notStartedHelp")}</Alert>;
  else if (!job) state = <Alert tone="info" title={t("none")} action={back}>{t("noneHelp")}</Alert>;
  else if (slow) state = <Alert tone="warning" title={t("slow")} action={back}>{t("slowHelp")}</Alert>;
  else if (pending) state = <Alert tone="info" title={name ? t("waitingFor", { name }) : t("waiting")}>{t("waitingHelp")}</Alert>;
  else if (job.state !== "completed") state = <Alert tone="danger" title={name ? t("failedFor", { name }) : t("failed")} action={back}>{t("failedHelp")}</Alert>;
  else if (!ready) state = <Alert tone="info" title={t("gone")} action={back}>{t("goneHelp")}</Alert>;
  else
    state = (
      <Alert tone="success" title={t("ready", { name: name! })}>
        {job.finishedAt && t("readyAt", { at: formatDateTime(job.finishedAt, { timeZone }), zone: timeZone, hours: CARD_PDF_HOURS })}
      </Alert>
    );
  return (
    <SignedInShell current={menuPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        {state}
        {ready && !notStarted && (
          <>
            <p>
              <a className="ma-btn ma-btn-primary" href="/membership/card/pdf/download" download>
                <Download className="ma-icon" aria-hidden />
                {t("download")}
              </a>
            </p>
            <p>{back}</p>
          </>
        )}
        {pending && !slow && <p>{back}</p>}
        {pending && <Refresh />}
      </section>
    </SignedInShell>
  );
}
