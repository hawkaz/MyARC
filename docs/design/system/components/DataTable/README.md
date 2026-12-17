# DataTable

A data table lists records (members, payments, events) for scanning, sorting and acting on.

**Build on:** `Table`, `TableHeader`, `Column`, `TableBody`, `Row` and `Cell` from react-aria-components, styled with `ma-table` inside `ma-table-wrap`.

**The consumer provides:** the columns (with which ones sort), the rows, the current sort, and optional row selection and row actions.

- Header cells use `small` in `ink-muted` with a 2px `line-strong` rule; rows are divided by `line`, and hover gives `surface-sunken`.
- Callsign columns use `ma-callsign`. Money and counts use `ma-num`: right-aligned, tabular figures.
- Sortable headers are buttons with the sort icon and `aria-sort` on the column. The first click sorts ascending.
- Statuses in a table are `StatusBadge`s, never colored text.
- The wrapper scrolls sideways on narrow screens; the page itself never does. On phones, prefer one `MemberCard` per row.
- Put the row count in the page description ("214 members"), and an empty table shows a sentence and the next step, not an empty grid.
