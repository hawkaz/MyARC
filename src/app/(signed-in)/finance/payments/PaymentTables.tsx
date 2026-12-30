"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import type { PaymentStatus } from "@/lib/payments/refunds";
import styles from "./payments.module.css";

export type PaymentListRow = {
  id: string;
  date: string;
  payer: string;
  method: string;
  gross: string;
  fee: string;
  net: string;
  status: PaymentStatus;
  statusLabel: string;
  refunded: string | null;
  pending: string | null;
  /** Where to refund it, for someone with finance.post while something is left; otherwise null. */
  refundHref: string | null;
  refundLabel: string;
};
export type PayoutListRow = { id: string; date: string; method: string; amount: string };

// A partial refund is finished, so it isn't shown with the clock that means pending.
const tones = { paid: "success", partlyRefunded: "info", refunded: "info" } as const;

/** Payments with gross, fee and net, and a status that says what was refunded or is pending. */
/** The status word with its icon, and what was refunded and is pending under it. */
export function PaymentStatusCell({ row }: { row: Pick<PaymentListRow, "status" | "statusLabel" | "refunded" | "pending"> }) {
  return (
    <div className={styles.stack}>
      <StatusBadge tone={tones[row.status]}>{row.statusLabel}</StatusBadge>
      {row.refunded && <span className="ma-muted">{row.refunded}</span>}
      {row.pending && <span className="ma-muted">{row.pending}</span>}
    </div>
  );
}

export function PaymentsTable({ rows, empty, canRefund }: { rows: PaymentListRow[]; empty: string; canRefund: boolean }) {
  const t = useTranslations("paymentList");
  const columns: DataTableColumn<PaymentListRow>[] = [
    { id: "date", name: t("date"), cell: (row) => row.date },
    { id: "payer", name: t("payer"), cell: (row) => row.payer },
    {
      id: "status",
      name: t("statusColumn"),
      cell: (row) => <PaymentStatusCell row={row} />,
    },
    { id: "method", name: t("method"), cell: (row) => row.method },
    { id: "gross", name: t("gross"), numeric: true, cell: (row) => row.gross },
    { id: "fee", name: t("fee"), numeric: true, cell: (row) => row.fee },
    { id: "net", name: t("net"), numeric: true, cell: (row) => row.net },
    ...(canRefund
      ? [
          {
            id: "refund",
            name: t("refund"),
            cell: (row: PaymentListRow) =>
              row.refundHref && (
                <Link className="ma-btn" href={row.refundHref} aria-label={row.refundLabel}>
                  {t("refund")}
                </Link>
              ),
          },
        ]
      : []),
  ];
  return <DataTable label={t("paymentsTable")} columns={columns} rows={rows} empty={empty} />;
}

/** Payouts from each processor to the bank. */
export function PayoutsTable({ rows, empty }: { rows: PayoutListRow[]; empty: string }) {
  const t = useTranslations("paymentList");
  const columns: DataTableColumn<PayoutListRow>[] = [
    { id: "date", name: t("arrived"), cell: (row) => row.date },
    { id: "method", name: t("method"), cell: (row) => row.method },
    { id: "amount", name: t("amount"), numeric: true, cell: (row) => row.amount },
  ];
  return <DataTable label={t("payouts")} columns={columns} rows={rows} empty={empty} />;
}

