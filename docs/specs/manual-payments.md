# Recording Zelle, cash and check payments

Requirements: P1-08
Issue: #136

## The job

The treasurer records a payment made outside the app (Zelle, cash or check) against an application or a member's renewal, so it moves the application or renewal on exactly as a processor's payment does.

## Who uses it

The treasurer and anyone else with `finance.post`; applicants and members, whose application or renewal the payment completes.

## Design

- A manual payment is a `payment` row like any other, stored by `recordEvent` (payments-core) with the method as its provider (`zelle`, `cash` or `check`), fee 0 and net equal to gross. `recordEvent` then routes a paid application (`routeApplication`) and renews a paid term (`renewTerm`) in the same transaction, so there is one path for both kinds of payment, and whatever stops renewal reminders for an online payment (a later term, docs/specs/renewals.md) stops them for a manual one.
- `recordEvent` takes an `actor` option, so the audit entry names the person who recorded the payment instead of `payments:<provider>`.
- A new append-only table, `manual_payment`, holds what a processor would otherwise know: the payment it belongs to, the payer's name as written (an applicant isn't a person yet), the reference (Zelle confirmation or check number) and who recorded it. UPDATE, DELETE and TRUNCATE are rejected as on the other payment tables; a mistake is corrected by a refund (#137), never an edit.
- `recordManualPayment(tx, actorPersonId, input)` in `src/lib/payments/manual.ts` checks `finance.post`, the input and the purpose, then calls `recordEvent` and inserts the `manual_payment` row. The form's key (a UUID made when the form is shown) is the provider's payment ID, and `manual-<key>` the event ID, so sending the same form twice records one payment.
- Purposes: an application that is waiting for payment (`purpose_type` `application`), or a member's expiring term that isn't renewed yet (`purpose_type` `renewal`, `purpose_id` the term's ID). For a renewal the payer person is the term's person.
- The date is the club's calendar date of the payment; it is stored as noon on that date in the club's time zone, so it reads as the same date wherever it is shown.

## Acceptance criteria

### Server side (part 1)

1. `manual_payment` has `club_id` and the club policy, `payment_id` (same club, one row per payment), `payer_name` (1 to 200 characters), `reference` (up to 100 characters), `recorded_by_person_id` (same club) and `created_at`; another club's rows can't be read, and UPDATE, DELETE and TRUNCATE are rejected, also for the table owner.
2. `recordManualPayment` stores a `payment` with provider `zelle`, `cash` or `check`, gross the amount in cents, fee 0, net the amount, currency `USD`, the purpose, and paid at noon of the given date in the club's time zone, plus its `manual_payment` row; it writes a `payment.recorded` audit entry whose actor is the person who recorded it.
3. It refuses (`ManualPaymentError`), recording nothing, for a person without `finance.post` (`forbidden`); a method other than the three, an amount that isn't a whole number of cents from 1 to 10,000,000, an empty payer or one over 200 characters, a reference over 100 characters, a missing reference for Zelle or check, a form key that isn't a UUID (`invalid` with no field), or a date after the club's today or before 2000 (`invalid`, naming every wrong field unless said otherwise); an application or term that isn't the club's (`notFound`); an application not waiting for payment, or a term that never expires, isn't active, in grace or lapsed, or is already renewed (`notDue`).
4. Recording the same form key twice records one payment and returns `duplicate` the second time.
5. A manual payment of the price moves an application to the same state as a processor's payment of the same amount through the webhook: waiting for approval for a manual type; approved, with the same member, member record and term (type, status, dates, price), for an automatic type. A test proves both paths reach the same state. A payment below the amount due leaves the application waiting for payment.
6. A manual renewal payment of the price creates the same next term as a processor's renewal payment (type, status, start and end dates, price) and moves a term in grace back to active; a test proves both paths reach the same state, and that the renewed term is then counted as renewed, which is what stops reminders.
7. The result says what the payment did (approved, waiting for approval, still waiting for payment, renewed, or not renewed), and when it approved an application, gives the application's ID, so the applicant can be emailed after the transaction commits, as the webhook does.
8. `manual_payment` is in the full data export, with column headings from `messages/en-US.json`.

### Recording screen (part 2)

9. `/finance/payments/record`, for people with `finance.post` (a 404 for anyone else), records a manual payment: method (Zelle, cash, check), what it is for (an application waiting for payment, or a member's renewal), payer, reference, date (today by default) and amount in dollars and cents. Saving validates each field, says which is wrong and links to it from an error summary; success says what was recorded and what it did (application moved on, membership renewed, or still short).
10. The finance menu links to the screen for people with `finance.post`.
11. All interface text comes from `messages/en-US.json`; the screen uses only `src/ui` components, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Record a payment:** the form and one primary action, Record payment. Empty: with no application waiting for payment and no member with an expiring term, the purpose list says there is nothing to record a payment for. Loading: the button shows it is busy. Error: error summary linking to each wrong field. Success: an alert with what was recorded and its effect, and an empty form with a new key.

## Settings

None.

## Out of scope

- The payment list (#137). Manual payments are `payment` rows, so they appear there with the method as the provider.
- Refunds and corrections (#137): a wrong manual payment is refunded, never edited or deleted.
- Payments for anything but an application or a renewal (donations, events).
- Ledger postings (Phase 2): a manual payment posts like any other, with an undeposited funds account instead of a processor's clearing account.

## Assumptions

- Two pull requests: server side, then the recording screen. Only the second closes the issue.
- The method is the payment's provider, as payments-core planned, so no migration changes `payment`.
- A reference is required for Zelle and check (the confirmation or check number) and optional for cash.
- Partial payments are allowed; the application or renewal waits until payments cover the amount due, as with processor payments.
- The amount is capped at $100,000 to catch typing mistakes.
- A payment can't be dated in the future or before 2000.
- A term already renewed takes no renewal payment, so money isn't recorded against nothing; an application not waiting for payment takes none either.
- The purpose is one list of every application waiting for payment and every renewal that is due, by name; choosing one fills in the payer (the applicant's or member's name) and the amount (the amount due, or the type's price for a renewal), both of which the treasurer can change.
- A renewal's amount offered is the type's current price, which is what `renewTerm` checks against for a whole-year term.
- The screen is at `/finance/payments/record`, next to where the payment list (#137) goes, with its own menu item, Record a payment.
- The applicant is emailed after the payment approves an application, as after a webhook; a failed email doesn't undo the payment.
- The audit entry carries amounts and IDs only, as for processor payments; the payer's name and reference are in `manual_payment`, not the audit log.

## Open questions

None.
