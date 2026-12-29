"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn, type StatusTone } from "@/ui";
import styles from "./approvals.module.css";

export type QueueRow = { id: string; name: string; callSign: string | null; type: string; householdCount: number; status: string; tone: StatusTone; submitted: string };

/** The waiting applications in two columns, so a phone shows the status: the name links to the application, with the call sign and type under it, and the submitted date sits under the status. */
export function QueueTable({ rows }: { rows: QueueRow[] }) {
  const t = useTranslations("approvals");
  const columns: DataTableColumn<QueueRow>[] = [
    {
      id: "applicant",
      name: t("applicant"),
      cell: (row) => (
        <div className={styles.stack}>
          <Link className="ma-link" href={`/membership/approvals/${row.id}`}>
            {row.name}
          </Link>
          {row.callSign && <span className="ma-callsign">{row.callSign}</span>}
          <span className="ma-muted">{row.type}</span>
          {row.householdCount > 0 && <span className="ma-muted">{t("householdCount", { count: row.householdCount })}</span>}
        </div>
      ),
    },
    {
      id: "status",
      name: t("status"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>
            <StatusBadge tone={row.tone}>{row.status}</StatusBadge>
          </span>
          <span className="ma-muted">{t("submittedOn", { date: row.submitted })}</span>
        </div>
      ),
    },
  ];
  return <DataTable label={t("tableLabel")} columns={columns} rows={rows} empty={t("empty")} />;
}
