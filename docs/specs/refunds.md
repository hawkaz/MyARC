# Refunds and the payment list

Requirements: P1-09
Issue: #137

## The job

The treasurer sees every payment, refund and payout with its gross, fee and net, and refunds all or part of a payment, so the club's records show what came in, what went back and why.

## Who uses it

The treasurer and anyone else with `finance.view` (the list) or `finance.post` (refunds); membership managers, who see a refunded payment on the member record.

## Design

- A refund is a new `refund` row against the original payment (payments-core, ADR 0008); a payment is never changed. The database already refuses refunds that add up to more than the gross.
- A new append-only table, `refund_request`, records each refund someone starts in the app: the payment, a key (a UUID made when the form is shown), the amount, how the money goes back (`method`: `processor` for a refund through the processor, or `zelle`, `cash` or `check`), a reference, the processor's refund ID and who asked. UPDATE, DELETE and TRUNCATE are rejected as on the other payment tables.
- `refundPayment(tx, actorPersonId, input, { providers })` in `src/lib/payments/refunds.ts` checks `finance.post` and the input, locks the payment row and works out what is left to refund: the gross, less recorded refunds, less refunds asked of the processor in the last 14 days that its webhook hasn't confirmed yet.
  - **A processor payment** (a provider with a registered adapter, such as Stripe, Square or PayPal) is refunded through the adapter's `refund`, with the form's key as the idempotency key, so sending the form twice refunds once. The `refund_request` row keeps the processor's refund ID. The `refund` row itself comes from the processor's webhook, which knows the fee the processor gives back; until then the payment shows a pending refund, and the pending amount counts against what is left.
  - **Any other payment** (Zelle, cash, check or imported history) is refunded by hand: the treasurer says how the money went back, a reference and the date. `recordEvent` stores the `refund` row at once (fee returned 0, the form's key as the refund ID, event ID `manual-refund-<key>`), with the person as the audit actor, and the `refund_request` row is written beside it.
- `listPayments(tx, filters)` returns payments newest first with payer, provider, gross, fee, net, refunded, pending and status (`paid`, `partlyRefunded`, `refunded`), filtered by the club's calendar dates (from, to), provider and status; `listPayouts` returns payouts for the same dates and provider. The fee shown is the one recorded with each payment (ADR 0027: no fee guidance).

## Acceptance criteria

### Server side (part 1)

1. `refund_request` has `club_id` and the club policy, `payment_id` (same club), `key` (unique per club), `amount_cents` (positive), `method` (`processor`, `zelle`, `cash` or `check`), `reference` (up to 100 characters), `provider_refund_id`, `requested_by_person_id` (same club) and `created_at`; another club's rows can't be read, and UPDATE, DELETE and TRUNCATE are rejected, also for the table owner.
2. A manual refund of part of a Zelle, cash or check payment stores a `refund` row against it (amount, fee returned 0, refunded at noon of the given date in the club's time zone) and a `refund_request` row, and writes a `refund.recorded` audit entry whose actor is the person.
3. A refund of a processor payment calls the adapter's `refund` with the processor's payment ID, the amount and the form's key, and stores a `refund_request` row with the refund ID it returns and a `refund.requested` audit entry; it stores no `refund` row until the webhook does. Tests use the test adapter; no live call is made.
4. `refundPayment` refuses (`RefundError`), recording nothing, for a person without `finance.post` (`forbidden`); a key that isn't a UUID, an amount that isn't a whole number of cents from 1 up (`invalid`, naming the field); for a manual refund also a method other than Zelle, cash or check, a reference over 100 characters or missing for Zelle or check, a date after the club's today or before the payment (`invalid`, naming every wrong field); a payment that isn't the club's (`notFound`); an amount over what is left, counting pending processor refunds (`tooMuch`); a processor the club hasn't connected (`notConnected`); a processor that refuses or fails (`failed`).
5. Sending the same key twice refunds once and returns `duplicate`.
6. `listPayments` gives each payment's gross, fee, net, refunded and pending cents and status, newest first; filters by from and to date (club calendar dates of `paid_at`), provider and status each narrow the list. A payment refunded in full has status `refunded`, in part `partlyRefunded`.
7. `listPayouts` gives payouts newest first with amount and arrival, filtered by the same dates and provider.
8. `refund_request` is in the full data export, with column headings from `messages/en-US.json`.

### Screens (part 2: the list and member record; part 3: the refund screen)

9. `/finance/payments`, for people with `finance.view` (a 404 for anyone else), lists payments with date, payer, provider, gross, fee, net and status, and payouts below, with filters for date range, provider and status that keep their values in the address.
10. For people with `finance.post`, each payment that has something left to refund links to `/finance/payments/<id>/refund`, which shows the payment, what is left and its refunds, and refunds all or part of it: through the processor for a processor payment, or by hand (method, reference, date) for any other. Saving validates each field and links to it from an error summary; success returns to the list with what was refunded.
11. A payment refunded in full or in part shows as refunded in the list and in a Payments section on the member record of its payer.
12. The finance menu links to the list for people with `finance.view`.
13. All interface text comes from `messages/en-US.json`; screens use only `src/ui` components, work by keyboard alone and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Payment list:** filters, then a table of payments and a table of payouts. Empty: says no payments match and how to clear the filters, or that there are none yet. Loading: the filters are a plain form, so the browser shows the page loading; a loading page would stream the answer before a missing permission could make it a 404. Error: an invalid filter value is ignored and the filter shows empty; From and To given the wrong way round are swapped.
- **Refund a payment:** the payment's details, what is left to refund, its earlier refunds, and the form with one primary action, Refund. Loading: the button shows it is busy. Error: error summary linking to each wrong field, or an alert for a processor that refused. Success: back to the list with an alert. Nothing left: says it is refunded in full and shows no form.
- **Member record:** a Payments section listing the member's payments with date, amount and status; empty says there are none.

## Settings

None.

## Out of scope

- Undoing what a payment did: a refunded application fee or renewal doesn't withdraw the application or end the term; the membership manager does that.
- Refunding a payout, or refunds that don't belong to a payment.
- Emailing the payer about a refund.
- Ledger postings (Phase 2): each refund posts from its `refund` row as payments-core says.

## Assumptions

- Three pull requests: server side; the payment list and member record; the refund screen. Only the third closes the issue.
- The member record's Payments section shows to everyone who can open the member record (`membership.view`), since membership managers need to see a refunded payment there.
- The payment list's method filter offers Stripe, Square, PayPal, Zelle, cash, check and imported; the menu item is called Payment list, as Payments already names the payment settings.
- A processor payment is one whose provider has a registered adapter (`stripe`, `square`, `paypal`); every other provider (`zelle`, `cash`, `check`, `import`) is refunded by hand, since there is no processor to ask.
- The processor's webhook records the refund, as the adapters already do, because only it knows the fee given back, and a `refund` row can't be corrected later. A request the webhook hasn't confirmed shows as pending and counts against what is left, so the same money can't be refunded twice.
- A processor refund the webhook hasn't confirmed counts as pending for 14 days. The adapters ignore a refund the processor fails or cancels, so its request would otherwise hold the amount forever; after 14 days it stops counting, and the processor itself still refuses a refund over what is left.
- The processor is called inside the transaction with the payment row locked before anything is read, so two refunds at once are checked one after the other. If the transaction then fails, the processor has the refund under the form's key, so sending the form again refunds nothing more, and its webhook still records it.
- A manual refund can't be dated before its payment or after the club's today.
- The audit entries carry amounts and IDs only, as for payments.
- After a refund the list reads it back by the form's key (amount, payer, processor), so a changed address can't make the alert say something else. An amount over what is left isn't confirmed in the dialog; it goes straight to the check.
- A processor refund isn't driven end to end in the browser tests, as the shared test club may hold real processor keys; the unit tests cover it with the test adapter.
- The list shows the newest 200 matching payments and payouts and says when there are more; narrowing the dates shows older ones.

## Open questions

None.
