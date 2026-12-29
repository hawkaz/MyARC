"use client";
import { DataTable, Disclosure, type DataTableColumn } from "@/ui";

export type HistoryRow = { id: string; month: string; members: string };

// The members-by-month chart's text equivalent, one row per month, behind a disclosure (docs/specs/membership-dashboard.md).
export function HistoryTable({ rows, labels }: { rows: HistoryRow[]; labels: { show: string; table: string; month: string; members: string; empty: string } }) {
  const columns: DataTableColumn<HistoryRow>[] = [
    { id: "month", name: labels.month, cell: (row) => row.month },
    { id: "members", name: labels.members, cell: (row) => row.members, numeric: true },
  ];
  return (
    <Disclosure label={labels.show}>
      <DataTable label={labels.table} columns={columns} rows={rows} empty={labels.empty} />
    </Disclosure>
  );
}
