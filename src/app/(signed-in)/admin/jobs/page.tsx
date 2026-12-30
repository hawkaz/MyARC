import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDateTime } from "@/lib/format";
import { listJobs, type JobSummary } from "@/lib/jobs";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { Alert, Button, Select } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import jobStyles from "./jobs.module.css";
import { JobsTable, type JobRow } from "./JobsTable";
import { jobStateFilters, parseJobState } from "./states";

export const dynamic = "force-dynamic";

const path = "/admin/jobs";
// The filter's choice for every state; the address leaves the state out or names it.
const ALL = "all";
// The address field that holds the filter, kept after a retry.
const STATE = "state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("jobs");
  return { title: t("title") };
}

type Search = { state?: string | string[]; retried?: string; error?: string };

// The background jobs status page (P0-12). Anyone with admin.access sees the club's jobs; admin.settings retries a failed one.
export default async function JobsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { clubId, person } = await viewer();
  const { canOpen, canRetry } = await withClub(clubId, async (tx) => ({
    canOpen: await can(tx, person.id, "admin.access"),
    canRetry: await can(tx, person.id, "admin.settings"),
  }));
  if (!canOpen) notFound();
  const search = await searchParams;
  const state = parseJobState(search.state);
  const t = await getTranslations("jobs");
  const timeZone = await getSetting(clubId, "club.timeZone");
  // Plain names for the jobs the worker runs (src/worker/handlers.ts); any other job shows its stored name.
  const names: Record<string, string> = {
    "email.send": t("names.emailSend"),
    "backup.create": t("names.backupCreate"),
    "backup.upload": t("names.backupUpload"),
    "export.create": t("names.exportCreate"),
    "fcc.import": t("names.fccImport"),
    "fcc.license-check": t("names.fccLicenseCheck"),
    "payments.notify": t("names.paymentNotices"),
    "payments.daily-summary": t("names.paymentSummary"),
    "payments.paypal-payouts": t("names.paypalPayouts"),
    "renewals.daily": t("names.renewals"),
    "roster.pdf": t("names.rosterPdf"),
    "membership.card": t("names.membershipCard"),
  };
  let jobs: JobSummary[] | null = null;
  try {
    jobs = await listJobs(clubId, state ? { state } : {});
  } catch (error) {
    console.error("Listing jobs failed:", error);
  }
  const rows: JobRow[] = (jobs ?? []).map((job) => ({
    id: job.id,
    name: job.name,
    label: names[job.name] ?? job.name,
    state: job.state,
    attempts: job.attempts,
    error: job.error,
    created: formatDateTime(job.createdAt, { timeZone }),
    finished: job.finishedAt ? formatDateTime(job.finishedAt, { timeZone }) : null,
  }));
  // Every state in jobStateFilters; a unit test keeps the messages complete.
  const stateWords: Record<JobSummary["state"], string> = {
    created: t("states.created"),
    retry: t("states.retry"),
    active: t("states.active"),
    completed: t("states.completed"),
    failed: t("states.failed"),
    cancelled: t("states.cancelled"),
  };
  const options = [{ id: ALL, label: t("allStates") }, ...jobStateFilters.map((id) => ({ id, label: stateWords[id] }))];
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <div className={styles.section}>
          <h1 className="ma-title-1">{t("title")}</h1>
          <p className="ma-muted">
            {t("intro")} {t("timeZone", { zone: timeZone })}
          </p>
          {rows.length > 0 && <p>{t("count", { count: rows.length })}</p>}
        </div>
      </div>
      <div className={styles.section}>
        {search.retried && (
          <SaveResult keep={[STATE]}>
            <Alert tone="success" title={t("retried")} />
          </SaveResult>
        )}
        {search.error && (
          <SaveResult keep={[STATE]}>
            <Alert tone="danger" title={t("notRetried")}>
              {search.error === "forbidden" ? t("forbidden") : t("notRetriedFix")}
            </Alert>
          </SaveResult>
        )}
        <form method="get" action={path} className={styles.filter}>
          <Select label={t("stateLabel")} name="state" options={options} defaultSelectedKey={state ?? ALL} />
          <Button type="submit">{t("filter")}</Button>
        </form>
        {!canRetry && rows.some((job) => job.state === "failed") && <p>{t("readOnly")}</p>}
      </div>
      {jobs ? (
        <JobsTable rows={rows} stateWords={stateWords} canRetry={canRetry} state={state} empty={state ? t("emptyFiltered") : t("empty")} />
      ) : (
        <div className={jobStyles.results}>
          <Alert tone="danger" title={t("loadError")}>
            {t("loadErrorFix")}
          </Alert>
        </div>
      )}
    </SignedInShell>
  );
}
