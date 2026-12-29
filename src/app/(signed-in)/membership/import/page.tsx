import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDateTime } from "@/lib/format";
import { listMemberImports } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "./import.module.css";
import { ImportsTable } from "./ImportsTable";
import { Steps } from "./Steps";
import { UploadForm } from "./UploadForm";

export const dynamic = "force-dynamic";

const IMPORT_PATH = "/membership/import";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memberImport");
  return { title: t("title") };
}

// Step 1 of the member import wizard (P1-21, docs/specs/member-import.md): upload a CSV file. Needs membership.manage.
export default async function ImportPage() {
  const { clubId, person } = await viewer();
  const imports = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? listMemberImports(tx) : null));
  if (!imports) notFound();
  const t = await getTranslations("memberImport");
  const timeZone = await getSetting(clubId, "club.timeZone");
  return (
    <SignedInShell current={IMPORT_PATH}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <section className={styles.section}>
          <Steps step={1} />
          <p>{t("intro")}</p>
          <UploadForm />
        </section>
        <section className={styles.section} aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="ma-title-2">
            {t("recent")}
          </h2>
          <ImportsTable
            rows={imports.map((row) => ({ id: row.id, kind: row.kind, fileName: row.fileName, rows: row.rowCount, status: row.status, started: formatDateTime(row.createdAt, { timeZone }) }))}
          />
        </section>
      </div>
    </SignedInShell>
  );
}
