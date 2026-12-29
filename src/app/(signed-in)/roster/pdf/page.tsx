import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { club, withClub } from "@/db";
import { installedClubId } from "@/lib/install";
import { formatDateTime } from "@/lib/format";
import type { JobSummary } from "@/lib/jobs";
import { latestRosterPdfJob, readRosterPdf, rosterViewerLevel } from "@/lib/membership";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { Refresh } from "../../../Refresh";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "./pdf.module.css";

export const dynamic = "force-dynamic";

const PENDING = new Set(["created", "retry", "active"]);
// The roster's menu item stays selected on this page.
const rosterPath = "/roster";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rosterPdf");
  const clubId = await installedClubId();
  const clubName = clubId ? await withClub(clubId, async (tx) => (await tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)))[0]?.name) : undefined;
  return { title: t("pageTitle", { clubName: clubName || t("title") }) };
}

// A pending job counts as slow after this long, so a stopped worker doesn't leave someone waiting forever.
const SLOW_MS = 2 * 60 * 1000;
const isSlow = (job: JobSummary) => Date.now() - job.createdAt.getTime() > SLOW_MS;

// The signed-in person's newest roster PDF (docs/specs/roster-export.md): none, waiting, failed or ready.
// Only their own job is found, and only for someone who may download the roster. Each state's alert
// is its own live region, so the change from waiting to ready is announced after a refresh.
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
  const notStarted = (await searchParams).error === "start";
  const t = await getTranslations("rosterPdf");
  const back = (
    <Link className="ma-link" href={rosterPath}>
      {t("backToRoster")}
    </Link>
  );
  const pending = !notStarted && job !== undefined && PENDING.has(job.state);
  const slow = pending && isSlow(job);
  let state: ReactNode;
  // When queueing failed, only that is shown: an older PDF on offer would look like the new one.
  if (notStarted) state = <Alert tone="danger" title={t("notStarted")} action={back}>{t("notStartedHelp")}</Alert>;
  else if (!job) state = <Alert tone="info" title={t("none")} action={back}>{t("noneHelp")}</Alert>;
  else if (slow) state = <Alert tone="warning" title={t("slow")} action={back}>{t("slowHelp")}</Alert>;
  else if (pending) state = <Alert tone="info" title={t("waiting")}>{t("waitingHelp")}</Alert>;
  else if (job.state !== "completed") state = <Alert tone="danger" title={t("failed")} action={back}>{t("failedHelp")}</Alert>;
  else if (!ready) state = <Alert tone="info" title={t("gone")} action={back}>{t("goneHelp")}</Alert>;
  else
    state = (
      <Alert tone="success" title={t("ready")}>
        {job.finishedAt && t("readyAt", { at: formatDateTime(job.finishedAt, { timeZone }), zone: timeZone })}
      </Alert>
    );
  return (
    <SignedInShell current={rosterPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        {state}
        {ready && !notStarted && (
          <>
            <p>
              <a className="ma-btn ma-btn-primary" href="/roster/pdf/download" download>
                <Download className="ma-icon" aria-hidden />
                {t("download")}
              </a>
            </p>
            <p>{back}</p>
          </>
        )}
        {pending && !slow && (
          <>
            <p>{back}</p>
            <Refresh />
          </>
        )}
        {slow && <Refresh />}
      </section>
    </SignedInShell>
  );
}
