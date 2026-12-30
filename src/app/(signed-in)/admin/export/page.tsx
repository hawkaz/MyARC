import { Download } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { latestExportJob } from "@/lib/export";
import { formatDateTime } from "@/lib/format";
import type { JobState } from "@/lib/jobs";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { Alert, Button, StatusBadge, type StatusTone } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { SaveResult } from "../SaveResult";
import styles from "../admin.module.css";
import { startExport } from "./actions";
import { Refresh } from "../../../Refresh";

export const dynamic = "force-dynamic";

const path = "/admin/export";
const tones: Record<JobState, StatusTone> = { created: "warning", retry: "warning", active: "info", completed: "success", failed: "danger", cancelled: "danger" };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dataExport");
  return { title: t("title") };
}

// Full data export (P0-16, docs/specs/data-export.md). Only people with admin.export open it.
export default async function DataExportPage({ searchParams }: { searchParams: Promise<{ started?: string; error?: "start" | "busy" | "download" }> }) {
  const { clubId, person } = await viewer();
  const loaded = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "admin.export"))) return null;
    return { timeZone: await readSetting(tx, clubId, "club.timeZone") };
  });
  if (!loaded) notFound();
  const latest = await latestExportJob(clubId);
  const { started, error } = await searchParams;
  const t = await getTranslations("dataExport");
  const at = (value: Date) => formatDateTime(value, { timeZone: loaded.timeZone });
  const pending = latest && ["created", "retry", "active"].includes(latest.state);
  const ready = latest?.state === "completed";
  const statusLabels: Record<JobState, string> = {
    created: t("status.created"),
    retry: t("status.retry"),
    active: t("status.active"),
    completed: t("status.completed"),
    failed: t("status.failed"),
    cancelled: t("status.cancelled"),
  };
  const errors = { start: t("failedToStart"), busy: t("busy"), download: t("downloadGone") };
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.sections}>
        <section className={styles.section}>
          {started && (
            <SaveResult>
              <Alert tone="success" title={t("started")} />
            </SaveResult>
          )}
          {error && (
            <SaveResult>
              <Alert tone={error === "busy" ? "warning" : "danger"} title={errors[error] ?? t("failedToStart")} />
            </SaveResult>
          )}
          <p>{t("intro")}</p>
          <p className="ma-muted">{t("privacy")}</p>
          <form action={startExport} className={styles.form}>
            {pending ? (
              <>
                <Button type="submit" variant="primary" isUnavailable aria-describedby="export-busy">
                  {t("start")}
                </Button>
                <p id="export-busy" className="ma-muted">
                  {t("busy")}
                </p>
              </>
            ) : (
              <Button type="submit" variant={ready ? "secondary" : "primary"}>
                {ready ? t("startAgain") : t("start")}
              </Button>
            )}
          </form>
        </section>
        <section className={styles.section} aria-labelledby="latest-title">
          <h2 id="latest-title" className="ma-title-2">
            {t("latestTitle")}
          </h2>
          <div role="status" className={styles.section}>
            {!latest && <p>{t("none")}</p>}
            {latest && (
              <>
                <p>
                  <StatusBadge tone={tones[latest.state]}>{statusLabels[latest.state]}</StatusBadge>
                </p>
                <p className="ma-muted">
                  {ready && latest.finishedAt ? t("finished", { at: at(latest.finishedAt) }) : t("requested", { at: at(latest.createdAt) })}
                </p>
                {pending && <p className="ma-muted">{t("waitingHelp")}</p>}
                {(latest.state === "failed" || latest.state === "cancelled") && <p>{t("failedHelp")}</p>}
              </>
            )}
          </div>
          {ready && (
            <p>
              <a className="ma-btn ma-btn-primary" href={`${path}/download`}>
                <Download className="ma-icon" aria-hidden />
                {t("download")}
              </a>
            </p>
          )}
          {pending && <Refresh />}
        </section>
      </div>
    </SignedInShell>
  );
}
