"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn, type StatusTone } from "@/ui";
import styles from "./import.module.css";

export type ImportListRow = { id: string; kind: "members" | "payments"; fileName: string; rows: number; started: string; status: "draft" | "queued" | "done" | "failed" };

const TONES: Record<ImportListRow["status"], StatusTone> = { draft: "info", queued: "info", done: "success", failed: "danger" };

/** The club's recent imports: the file links to where it is in the wizard, with its rows and when it was uploaded. */
export function ImportsTable({ rows }: { rows: ImportListRow[] }) {
  const t = useTranslations("memberImport");
  const statuses: Record<ImportListRow["status"], string> = { draft: t("statuses.draft"), queued: t("statuses.queued"), done: t("statuses.done"), failed: t("statuses.failed") };
  const kinds: Record<ImportListRow["kind"], string> = { members: t("kinds.members"), payments: t("kinds.payments") };
  const columns: DataTableColumn<ImportListRow>[] = [
    {
      id: "file",
      name: t("file"),
      cell: (row) => (
        <div className={styles.stack}>
          <Link className="ma-link" href={`/membership/import/${row.id}${row.status === "draft" ? "" : "/result"}`} aria-label={t("open", { name: row.fileName })}>
            {row.fileName}
          </Link>
          <span className="ma-muted">
            {t("kindAndRows", { kind: kinds[row.kind], rows: t("rowCount", { count: row.rows }), started: row.started })}
          </span>
        </div>
      ),
    },
    {
      id: "status",
      name: t("status"),
      cell: (row) => (
        <span>
          <StatusBadge tone={TONES[row.status]}>{statuses[row.status]}</StatusBadge>
        </span>
      ),
    },
  ];
  return <DataTable label={t("recent")} columns={columns} rows={rows} empty={t("noImports")} />;
}
