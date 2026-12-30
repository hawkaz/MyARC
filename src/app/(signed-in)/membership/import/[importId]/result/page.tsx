import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatMoney } from "@/lib/format";
import { getMemberImport, type ImportCounts } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { Alert } from "@/ui";
import { SignedInShell } from "../../../../SignedInShell";
import { viewer } from "../../../../viewer";
import styles from "../../import.module.css";
import { problemRows } from "../../labels";
import { ProblemsTable } from "../../ProblemsTable";
import { Steps } from "../../Steps";
import { Counts } from "../../Counts";

export const dynamic = "force-dynamic";

const importPath = "/membership/import";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memberImport");
  return { title: `${t("steps.result")} – ${t("title")}` };
}

// Step 4 of the member import wizard: the import running, done with its counts, or failed with its problems. Needs membership.manage.
export default async function ResultPage({ params }: { params: Promise<{ importId: string }> }) {
  const { clubId, person } = await viewer();
  const { importId } = await params;
  const found = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? getMemberImport(tx, importId) : null));
  if (!found) notFound();
  if (found.status === "draft") redirect(`${importPath}/${importId}`);
  const t = await getTranslations("memberImport");
  const counts = found.counts;
  const problems = found.status === "failed" ? await problemRows(found.problems, found) : [];
  const done = (c: Record<string, number>) =>
    found.kind === "payments"
      ? t("resultDonePayments", { count: c.newPayments ?? 0, amount: formatMoney(c.amountCents ?? 0) })
      : t("resultDone", { newPeople: (c as ImportCounts).newPeople, terms: (c as ImportCounts).terms });
  return (
    <SignedInShell current={importPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <Steps step={4} />
        {found.status === "queued" && (
          <>
            <Alert tone="info" title={t("statuses.queued")}>
              {t("resultQueued")}
            </Alert>
            <div className={styles.actions}>
              <Link className="ma-btn" href={`${importPath}/${importId}/result`}>
                {t("refresh")}
              </Link>
            </div>
          </>
        )}
        {found.status === "done" &&
          (counts ? (
            <>
              <Alert tone="success" title={t("resultDoneTitle", { file: found.fileName })}>
                {done(counts)}
              </Alert>
              <section className={styles.section} aria-labelledby="counts-heading">
                <h3 id="counts-heading" className="ma-title-3">
                  {t("countsDone")}
                </h3>
                <Counts counts={counts} kind={found.kind} />
              </section>
            </>
          ) : (
            <Alert tone="success" title={t("resultDoneTitle", { file: found.fileName })}>
              {t("resultUnknown")}
            </Alert>
          ))}
        {found.status === "failed" && (
          <>
            <Alert tone="danger" title={t("resultFailed")}>
              {t("resultFailedIntro")}
            </Alert>
            {problems.length > 0 && (
              <section className={styles.section} aria-labelledby="problems-heading">
                <h3 id="problems-heading" className="ma-title-3">
                  {t("problemsHeading")}
                </h3>
                <ProblemsTable rows={problems} />
              </section>
            )}
          </>
        )}
        {found.status !== "queued" && (
          <div className={styles.actions}>
            <Link className="ma-btn ma-btn-primary" href={importPath}>
              {found.status === "failed" ? t("uploadFixed") : t("another")}
            </Link>
          </div>
        )}
      </div>
    </SignedInShell>
  );
}
