"use client";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import styles from "./import.module.css";

export type PaymentSampleRow = { id: string; line: number; payer: string; callSign: string | null; matched: boolean; problems: boolean; payment: string; fee: string | null; recorded: boolean };

/** The first payments as they will be imported: who paid (matched or not), and the payment with its fee, in three columns so a phone shows them. */
export function PaymentSampleTable({ rows }: { rows: PaymentSampleRow[] }) {
  const t = useTranslations("memberImport");
  const columns: DataTableColumn<PaymentSampleRow>[] = [
    { id: "line", name: t("line"), cell: (row) => row.line },
    {
      id: "payer",
      name: t("payer"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>{row.payer}</span>
          {row.callSign && <span className="ma-callsign">{row.callSign}</span>}
          {!row.matched && (
            <span>
              <StatusBadge tone="danger">{t("notMatched")}</StatusBadge>
            </span>
          )}
          {row.problems && (
            <span>
              <StatusBadge tone="danger">{t("hasProblems")}</StatusBadge>
            </span>
          )}
        </div>
      ),
    },
    {
      id: "payment",
      name: t("payment"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>{row.payment}</span>
          {row.fee && <span className="ma-muted">{row.fee}</span>}
          {row.recorded && (
            <span>
              <StatusBadge tone="info">{t("alreadyRecorded")}</StatusBadge>
            </span>
          )}
        </div>
      ),
    },
  ];
  return <DataTable label={t("paymentSampleTable")} columns={columns} rows={rows} empty={t("noRowsPayments")} />;
}
