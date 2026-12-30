# Import wizard: payment history

Requirements: P1-21 (payment history; members and households are in docs/specs/member-import.md)
Issue: #146

## The job

The membership manager brings the club's past payments over from the previous system's CSV export, each matched to a member already in the club, so every member's history and the treasurer's records are complete, seeing every problem by row and the file's totals to the cent before anything is saved.

## Who uses it

The membership manager and anyone with `membership.manage`, in the same wizard as the member import (docs/specs/member-import.md). The treasurer reads the payments later.

## The model

- **Payment import fields**: Name, or First name and Last name, Email and Call sign (who paid; at least one of them is required), Paid on (required), Amount (required), Fee (what a processor kept), For, and Reference (the previous system's payment number).
- **A row** is one payment by one person. Refunds are not imported.
- **`member_import.kind`**: `members` or `payments`. A payment import is a `member_import` row with kind `payments`: the same upload, column matching, status, counts, problems and job as a member import. `import_mapping.kind` keeps saved column choices apart, and a name is unique per kind.
- **Amounts** are read as text into integer cents, never through a floating-point number: `25`, `25.5`, `25.00`, `$1,234.56` and `1234.56` are accepted; more than two decimals, letters or a minus sign are not.
- **Matching the payer**: the call sign decides when it matches a member record; else an email that matches exactly one person (case ignored); else, only for a row with neither call sign nor email, a name that matches exactly one person (case and spaces at the ends ignored). The members are imported first, so their people are already in the club.
- **An imported payment** is a `payment` row (docs/specs/payments-core.md) with provider `import`, purpose type `renewal` (membership dues, counted with renewals paid online), `donation` or `other`, no purpose ID, currency `USD`, the fee from the file (0 when empty) and `paid_at` at 12:00 UTC on the date paid. The provider's payment ID is `ref:<reference>` when the row has a reference, else `row:<person ID>:<date>:<cents>:<n>`, where n counts identical payments earlier in the file, so running the same file again stores nothing new. No adapter is registered as `import`, so nothing ever sends an imported payment, or a refund of one, to a provider.

## Acceptance criteria

Part 1 (reading and checking the file, no database):

1. `suggestPaymentMapping(header)` matches each payment import field to the first column whose name, ignoring case, spaces, `_`, `-` and `.`, is one of the field's usual names (for example "Date", "Paid on" and "Payment date" for Paid on; "Amount", "Paid" and "Gross" for Amount), each column at most once, First name and Last name only when there is no full-name column.
2. `importCents(text)` returns integer cents for the amounts the model accepts and null for anything else; `importCents("0.1") + importCents("0.2")` is exactly 30.
3. `checkPaymentRows(header, rows, mapping, today)` returns each row as payment values and every problem as `{ row, field, code }` by file line: no name, email or call sign (`payer:required`); an email or call sign that isn't valid, as in the member import (`email:invalid`, `callSign:invalid`); no date (`paidOn:required`), a date that isn't `YYYY-MM-DD` or `M/D/YYYY` (`paidOn:invalid`) or is after `today` (`paidOn:future`); no amount (`amount:required`), one that can't be read (`amount:invalid`), zero (`amount:zero`) or negative, with a minus sign or in parentheses (`amount:refund`); a fee that can't be read (`fee:invalid`) or is more than the amount (`fee:tooLarge`); a For value that isn't dues (Membership, Dues or Renewal, stored as `renewal`), donation (Donation, Gift) or other (Other or empty) (`purpose:unknown`); a reference longer than 200 characters (`reference:tooLong`) or used by an earlier row (`reference:repeated`).
4. It also returns the file's totals: rows, amount, fee and net (amount − fee) in cents, summed over every row whose amount and fee (empty is 0) can both be read, so they match the file to the cent; a row with an unreadable amount adds nothing, not even its fee.
5. A mapping without Paid on, Amount, or any of Name, First name, Last name, Email and Call sign, or naming a header the file doesn't have, throws `ImportFileError` (`code` `mapping`).

Part 2 (the import kinds, planning and running):

6. `member_import` and `import_mapping` have a `kind` column (`members` by default, or `payments`), checked by the database and in the full data export with a plain-word header; the uploads, column choices and saved choices of part 2 of the member import keep each kind's fields and are listed by kind. `createMemberImport` takes the kind.
7. `planPaymentImport(tx, importId)` (`planImport` refuses a payment import with `kind:payments`) runs part 1's checks with today's date in the club's time zone, then matches each row's payer: no one (`payer:notFound`), an email that matches more than one person when the call sign didn't match (`email:ambiguous`), a name that matches more than one person (`name:ambiguous`), or a row matched by email to a person whose member record has a different call sign (`callSign:differs`). It returns the problems, the totals and the counts: payments new and already recorded, and people paying.
8. `startImport` and the `membership.import` job handle a payment import as they do a member import (`startImport` also refuses a file with no rows, `rows:empty`, for either kind; a retried job finds the import done and does nothing): the job plans again and, with no problems, stores each new payment in its one transaction with provider `import`, writes one `paymentImport.run` audit entry with the counts and totals (amounts only, no payer details), and sets the import `done`; with problems it saves only the failed status and its problems.
9. Running the same file a second time, or a new upload of it, stores no payment while each row matches the same person: the counts say every row was already recorded.
10. An imported payment is never sent to a provider: no adapter is registered as `import` (a test checks the registry), and checkout, webhooks and refunds (#137) look an adapter up by the payment's provider, so they find none.

Part 3 (the wizard):

11. The upload step asks what the file holds: members, or payment history, and recent imports show their kind. Step 2 lists the payment import fields for a payment import, with format help for dates, amounts, fees, For and Reference, and a refused matching marks the first required field without a column. The preview shows each payment with the club's name for the person it matched. The preview shows the counts and the totals (amount, fee and net, in dollars and cents), the problems table and the first 20 rows; a file with no payments says so and can't be imported (`startImport` also refuses it); the result shows the counts and totals. The wizard's steps, headings and rules are those of the member import, and the screens pass the same accessibility checks.

## Screens and states

- **Upload** (`/membership/import`): a "What's in the file" choice of Members or Payment history before the file field; recent imports show their kind.
- **Match columns**, **Preview** and **Result**: as for the member import, with the payment fields, the totals and the payment counts. A file with no rows can't be imported.

## Settings

None. Currency is USD, as for every payment in Phase 1.

## Out of scope

- Refunds, payouts and fees taken later; the payment method (cash, check, PayPal) as its own column; linking a payment to the term it paid for.
- Ledger postings (Phase 2). Imported payments are history from before the club's opening balances: the ledger must not post provider `import` through a processor clearing account, because no payout ever clears it.
- Undoing an import.

## Open questions

None.

## Assumptions

- Built in three pull requests: part 1 (this spec, reading and checking the file), part 2 (the kinds, planning and the job), part 3 (the screens).
- Payment imports reuse `member_import`, `import_mapping`, the upload checks and the job rather than new tables, so the wizard, its limits and its audit stay one; so this issue adds no new table, and the `kind` columns go into the export with the rest of those tables.
- The wizard's title becomes "Import members and payments"; the officers menu item stays "Import members", where the wizard starts.
- Provider `import` is the mark that a payment was imported; it fits the payment table's provider format, so no migration of `payment` is needed. The payment method from the old system is not kept, because the payment table has no column for it.
- A payment whose payer isn't in the club is refused (`payer:notFound`) rather than stored without a payer, because the history is for members; the manager imports the members first.
- Name matching, unlike the member import, compares with every person in the club, because a payment adds no one and a wrong match is refused only when the name is ambiguous.
- `paid_at` is 12:00 UTC on the date paid, which is the same calendar date in every US time zone, because the file has dates, not times.
- The fee defaults to 0, since most old systems record cash and checks without one.
- A date after today is refused, since history is in the past; any past date is accepted.
- The reference, when present, is what makes a payment the same on a second run; without one, the payer, date, amount and how many identical payments come before it in the file do. A reference already stored counts as already recorded even if the payer or amount in the new file differ, since the old system's number names the payment. A row without a reference that matches a different person on a later run (say, after the manager merges two people) is stored again; references avoid that.
- Membership dues are stored as `renewal`, the purpose type online renewals use, so reports count dues the same way whichever system took them.
