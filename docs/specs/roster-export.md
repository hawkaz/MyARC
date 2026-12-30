# Roster export

Requirements: P1-19
Issue: #144

## The job

A member downloads the roster as a CSV file or a tagged PDF, filtered by membership type, status and household, holding exactly what they see on the roster screen.

## Who uses it

- Members (`directory.view`) and the board (`directory.viewAll`): download what the roster shows them.
- Officers with `membership.view`: also filter by status and household.

## The model

- The export is built from `rosterFor` (docs/specs/roster.md), the function the roster screen uses, never from its own query: the same fields, the same hidden values, the same order.
- **Roster filter**: `{ membershipTypeId?, status?, householdId? }`, applied inside `rosterFor`, so the screen and the export list the same people for the same filter.
  - `membershipTypeId`: members whose shown membership type (the first current type by name, as on the roster) is that type. Allowed when the viewer sees the membership type field or has `membership.view`.
  - `status`: `active` (a current term that is active) or `grace` (current terms all in grace). Allowed only with `membership.view`.
  - `householdId`: members currently in that household. Allowed only with `membership.view`.
- A filter a viewer may not use is refused rather than ignored, so it can't be used to learn something the roster doesn't show.

## Acceptance criteria

1. `rosterFor(tx, viewer, filter)` takes an optional roster filter and lists only the members it matches; with no filter it behaves as before.
2. A filter the viewer may not use throws `MembershipError` `filter:notAllowed`; a status other than `active` or `grace`, or an ID that isn't a UUID, throws `filter:invalid`. An ID of another club, or of nothing, matches no one.
3. `rosterCsv(tx, viewer, filter)` returns `{ filename, csv }`: `roster-<YYYY-MM-DD>.csv` (today in the club’s time zone), a header row with the field names in `roster.fields` of `messages/en-US.json`, one column per field in `rosterFor`'s `fields` and one row per listed member, in its order. The license class is by name; an empty or hidden value is an empty cell; an address keeps its line breaks.
4. The CSV is written with the full data export's `toCsv` (#32): UTF-8 with a byte order mark, CRLF, RFC 4180 quoting, and a cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`.
5. A test proves, for every viewer (signed out, signed in without `directory.view`, a member, the board) against every visibility of every field, and for every hide choice against every viewer, that the CSV holds a field's header and value exactly when `rosterFor` lists that field and value for that viewer.
6. Each download by a signed-in viewer writes one `roster.export` audit entry with the format, the filter it applied (only its three keys) and the number of rows; a signed-out download writes none.
7. Part 2: `rosterPdf(tx, viewer, filter)` returns `{ filename, pdf }`, a tagged PDF (PDFKit, ADR 0017) with the document language `en-US`, the title "Roster · <club name>" shown in the viewer's title bar, the Atkinson Hyperlegible Next font, a heading, a summary and a table of the same fields and rows as the CSV, tagged as a table with column header cells, in that reading order. An empty or hidden value reads "Not shown", as on the screen. Tests read the PDF back and check the tags, title, language and font, and that its table cells equal the CSV's for every viewer against every visibility of every field and every hide choice.
8. Part 3: the roster page offers the filters a viewer may use, "Download CSV" and "Create PDF" to signed-in viewers with `directory.view`, for the list shown with the same filter. The CSV downloads at once. The PDF is made by a `roster.pdf` job in the worker (ADR 0017), as the viewer saw the roster when the job runs; a page shows the job's state, refreshes while it waits or runs, and offers "Download PDF" to the person who asked for it only. Without `directory.view`, or signed out, the download addresses answer not found. End-to-end tests download both as a member and as the board and check what they hold; the pages pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark.
9. No new table: the export writes only audit entries, which are already in the full data export.
10. All interface text comes from `messages/en-US.json`.

## Screens and states

- **Roster** (`/roster`): a Filter form above the table (membership type when allowed, status and household with `membership.view`), "Show" to apply it, and below it "Download CSV" and "Create PDF" for the list shown. Empty after filtering: "No current members match this filter." A refused filter answers not found.
- **Roster PDF** (`/roster/pdf`): the newest roster PDF job of the signed-in person: waiting or running (refreshing), failed (with Try again), or done with "Download PDF".

## Settings

None. The export follows `roster.visibility` and each member's roster privacy choices.

## Out of scope

- Exporting members who aren't current (lapsed, pending): the roster lists current members only.
- Choosing columns: the export has the fields the viewer sees.
- Mailing labels and other print layouts.

## Open questions

None.

## Assumptions

- Built in parts: part 1 the filter, the CSV and their tests; part 2 the PDF; part 3 the page's filters, the CSV download and the PDF job, with the end-to-end tests.
- The PDF is made in the worker, as ADR 0017 says for reports; the CSV, which needs no PDFKit, downloads straight from the web app. `rosterPdf` lives in its own file outside the membership index, so the web app never loads PDFKit.
- Downloads are for signed-in people with `directory.view`, not for the public: a visitor can read the public roster but has no use for a file of it, and this keeps anonymous bulk copies out.
- The type filter matches the type the roster shows (the first current type by name), so filtering never reveals a second type the roster doesn't show.
- Status and household aren't roster fields, so only viewers who already see them on member pages (`membership.view`) may filter by them.
- An empty or hidden value is an empty cell in the CSV (the screen's "Not shown" would get in the way in a spreadsheet); it still can't tell hidden from empty.
- The CSV has no person IDs, even for viewers with `membership.view`: it is for reading, not for importing.
- Exports are audited because they copy members' personal details out of MyARC.
- The PDF is US Letter, landscape when it has more than four columns, with a heading ("Roster"), a line with the club's name, the date and the member count, and the table; its header row repeats on each page. With no field shared it holds the roster screen's not-shared sentence; with no member matching, "No current members match."
- The PDF's fonts are the design system's Atkinson Hyperlegible Next as TrueType (ADR 0030), with the same characters as the screens' WOFF2 files (Latin letters and common punctuation). A character outside them, such as Ł, shows as an empty box in the PDF where a browser would borrow another font; the fields and values are still exactly the viewer's.
- In the PDF an empty or hidden value reads "Not shown", as on the screen, so a screen reader doesn't announce a blank cell; in the CSV it is an empty cell.
