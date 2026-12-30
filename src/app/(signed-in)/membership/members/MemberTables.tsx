"use client";
import { PaymentStatusCell, type PaymentListRow } from "../../finance/payments/PaymentTables";
import { useTranslations } from "next-intl";
import styles from "./members.module.css";
import { DataTable, StatusBadge, type DataTableColumn, type StatusTone } from "@/ui";

export type TermRow = { id: string; type: string; dates: string; status: string; tone: StatusTone };
export type HouseholdRow = { id: string; name: string; role: string };

/** A member's terms, newest first; the dates sit under the type, so the status keeps its word on a phone. */
export function TermsTable({ rows, empty }: { rows: TermRow[]; empty?: string }) {
  const t = useTranslations("members");
  const columns: DataTableColumn<TermRow>[] = [
    {
      id: "term",
      name: t("term"),
      cell: (row) => (
        <div className={styles.termCell}>
          <span>{row.type}</span>
          <span className="ma-muted">{row.dates}</span>
        </div>
      ),
    },
    { id: "status", name: t("termStatus"), cell: (row) => (
        <span className={styles.status}>
          <StatusBadge tone={row.tone}>{row.status}</StatusBadge>
        </span>
      ),
    },
  ];
  return <DataTable label={t("terms")} columns={columns} rows={rows} empty={empty ?? t("noTerms")} />;
}

/** The people in the member's current household and how each is covered. */
export function HouseholdTable({ rows }: { rows: HouseholdRow[] }) {
  const t = useTranslations("members");
  const columns: DataTableColumn<HouseholdRow>[] = [
    { id: "name", name: t("householdMember"), cell: (row) => row.name },
    { id: "role", name: t("householdRole"), cell: (row) => row.role },
  ];
  return <DataTable label={t("household")} columns={columns} rows={rows} empty={t("noHousehold")} />;
}

export type MemberPaymentRow = Pick<PaymentListRow, "id" | "date" | "method" | "gross" | "status" | "statusLabel" | "refunded" | "pending">;

/** A member's payments on their member record: date, method, amount and whether it was refunded. */
export function MemberPaymentsTable({ rows, empty }: { rows: MemberPaymentRow[]; empty?: string }) {
  const t = useTranslations("members");
  const columns: DataTableColumn<MemberPaymentRow>[] = [
    { id: "date", name: t("paymentDate"), cell: (row) => row.date },
    { id: "status", name: t("paymentStatus"), cell: (row) => <PaymentStatusCell row={row} /> },
    { id: "amount", name: t("paymentAmount"), numeric: true, cell: (row) => row.gross },
    { id: "method", name: t("paymentMethod"), cell: (row) => row.method },
  ];
  return <DataTable label={t("paymentsTable")} columns={columns} rows={rows} empty={empty ?? t("noPayments")} />;
}
