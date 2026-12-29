import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDateTime } from "@/lib/format";
import { latestRosterPdfJob, readRosterPdf, rosterViewerLevel } from "@/lib/membership";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { Refresh } from "../../admin/export/Refresh";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../../admin/admin.module.css";
import rosterStyles from "../../../(public)/roster/roster.module.css";

export const dynamic = "force-dynamic";

const PENDING = new Set(["created", "retry", "active"]);
// The roster's menu item stays selected on this page.
const rosterPath = "/roster";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rosterPdf");
  return { title: t("title") };
}

// The signed-in person's newest roster PDF (docs/specs/roster-export.md): waiting, failed or ready.
// Only their own job is found, and only for someone who may download the roster.
export default async function RosterPdfPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { clubId, person } = await viewer();
  const loaded = await withClub(clubId, async (tx) => {
    if ((await rosterViewerLevel(tx, person.id)) === "public") return null;
    const job = await latestRosterPdfJob(clubId, person.id);
    const ready = job?.state === "completed" && (await readRosterPdf(tx, clubId, person.id, job.id)) !== null;
    return { job, ready, timeZone: await readSetting(tx, clubId, "club.timeZone") };
  });
  if (!loaded) notFound();
  const { job, ready, timeZone } = loaded;
  const { error } = await searchParams;
  const t = await getTranslations("rosterPdf");
  const back = (
    <p>
      <Link className="ma-link" href={rosterPath}>
        {t("backToRoster")}
      </Link>
    </p>
  );
  return (
    <SignedInShell current={rosterPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        {error && (
          <Alert tone="danger" title={t("notStarted")}>
            {t("notStartedHelp")}
          </Alert>
        )}
        <div role="status" className={styles.section}>
          {!job && <p>{t("none")}</p>}
          {job && PENDING.has(job.state) && <p>{t("waiting")}</p>}
          {job && (job.state === "failed" || job.state === "cancelled") && (
            <Alert tone="danger" title={t("failed")}>
              {t("failedHelp")}
            </Alert>
          )}
          {job?.state === "completed" &&
            (ready ? (
              <Alert tone="success" title={t("ready")}>
                {job.finishedAt && t("readyAt", { at: formatDateTime(job.finishedAt, { timeZone }) })}
              </Alert>
            ) : (
              <p>{t("gone")}</p>
            ))}
        </div>
        {ready && (
          <p>
            <a className={`ma-btn ma-btn-primary ${rosterStyles.download}`} href="/roster/pdf/download">
              <Download className="ma-icon" aria-hidden />
              {t("download")}
            </a>
          </p>
        )}
        {back}
        {job && PENDING.has(job.state) && <Refresh />}
      </section>
    </SignedInShell>
  );
}
