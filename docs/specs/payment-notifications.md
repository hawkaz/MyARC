# Payment notifications

Requirements: P1-10
Issue: #138

## The job

The treasurer and the other positions the club chooses hear about payments by email, one email per payment or one summary a day, as each of them prefers, so nobody has to watch the payment list.

## Who uses it

Whoever holds a chosen position (the treasurer by default) receives the emails and chooses how. People with `finance.post` choose the positions.

## Design

- **Who is told:** the setting `payments.noticePositions` holds position names, matched as `auth.strongSignIn` matches them (trimmed, in any case); the default is `["Treasurer"]`. A recipient is a person whose position term covers today (as `currentHolders` counts it) in one of those positions and who has an email address. A person holding two chosen positions is one recipient; two people who share an address are two, each with their own choice.
- **How each is told:** a new table `payment_notice_choice` holds one row per person, with `mode` `each` (an email per payment) or `daily` (a daily summary). No row means `each`. `setPaymentNoticeChoice(tx, actor, personId, mode)` writes it with one audit entry, `paymentNoticeChoice.update`.
- **Which payments:** payments recorded (`created_at`) by a processor webhook or by hand. Imported history (provider `import`) is never announced. Refunds and payouts are not announced.
- **Sent once:** a new table `payment_notice` claims each email: for a payment email the recipient and the payment, for a summary the recipient and the club calendar date it covers, unique per recipient and payment or date. As for renewal reminders (docs/specs/renewals.md), the claim is inserted in its own committed transaction before the email is queued, and deleted only when nothing could be queued, so a job that runs twice, or two runs at once, never send one twice.
- **The per-payment job** `payments.notify` runs every 2 minutes for each club (`clubSchedules`), like the approver emails. It emails each `each` recipient about each payment recorded in the last 24 hours that they haven't been told about. The 24 hours keep a new recipient, or a club whose email was off, from receiving the whole history.
- **The daily summary job** `payments.daily-summary` runs at 07:05 in the club's time zone. It sends each `daily` recipient one email listing the payments recorded on the club's previous calendar day, with a total for each currency. A day with no payments sends nothing and claims nothing.
- **What the emails say:** amount (gross), payer's name (the person, the name typed for a manual payment, or the applicant's name), what it was for (application, renewal or other), how it was paid (the processor, Zelle, cash or check), when, a link to the payment list and a link to the recipient's choice page. Never a card or bank detail, a processor's payment ID or a manual payment's reference: MyARC doesn't store card or bank details, and a check number or Zelle reference stays in the app.
- While the finance module is off, the club has no email set up, or nobody holds a chosen position with an address, nothing is sent and nothing claimed. Payments that wait past 24 hours are not announced one by one; they still appear in the payment list.

## Acceptance criteria

### Server side (part 1: tables, setting and recipients; part 2: the jobs and emails)

1. `payment_notice_choice` has `club_id` and the club policy, `person_id` (same club, unique per club), `mode` (`each` or `daily`, other values rejected) and `updated_at`. `payment_notice` has `club_id` and the club policy, `person_id` (same club), `payment_id` (same club) or `summary_date`, exactly one of the two, and `sent_at`; a second row for the same person and payment, or the same person and date, is rejected. Another club's rows can't be read.
2. Both tables are in the full data export with plain-word headings.
3. `payments.noticePositions` is a list of up to 50 position names, defaulting to `["Treasurer"]`.
4. `paymentNoticeRecipients(tx)` returns, by email, each person with an email address who holds a chosen position today (names matched trimmed and in any case), with their mode (`each` without a choice row); not someone whose term ended or hasn't started, nor a holder of a position that isn't chosen; each person once, and two people sharing an address both.
5. `setPaymentNoticeChoice` stores `each` or `daily` for a person of the club, writes one audit entry when the mode changes and none when it doesn't, and refuses another mode or a person who isn't the club's.
6. The per-payment job sends each `each` recipient one email per payment recorded in the last 24 hours, through `sendEmail` (the transports from #16); a second run sends nothing more. It sends nothing about imported payments, payments older than 24 hours, or to `daily` recipients.
7. The daily summary job sends each `daily` recipient one email listing the payments recorded on the club's previous calendar day with their total for each currency; a second run the same day sends nothing more; a day with no payments sends nothing.
8. The emails hold the amount, payer, purpose, method and date, and neither the processor's payment ID nor a manual payment's reference.
9. With the finance module off or no email transport, neither job sends or claims anything.

### Screens (part 3)

10. On `/admin/payments`, people with `finance.post` choose which positions are told about payments from the club's positions; saving writes `payments.noticePositions` with an audit entry.
11. `/account/payment-emails`, in every signed-in person's menu, lets them choose an email per payment or a daily summary; it says when they hold no chosen position, and warns when their account has no email address. Both emails link to it.
12. All interface text comes from `messages/en-US.json`; the screens use only `src/ui` components, work by keyboard alone and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Payment emails (admin payment settings):** a checkbox group of the club's positions, Treasurer ticked by default, with a secondary Save (Save instructions stays the page's one primary action). Success names the positions saved, or says no payment emails are sent when none is chosen. Empty: the club has no positions, with a link to the positions page. Success and error alerts as on the other payment settings forms.
- **Payment emails (account):** a radio group, Email per payment or Daily summary, with Save, which shows it is saving while the form is sent. A person who holds no chosen position sees that they get no payment emails now, and can still choose for when they do.

## Settings

- `payments.noticePositions`: position names told about payments; default `["Treasurer"]`.

## Out of scope

- Emails about refunds, payouts or failed payments.
- Turning emails off for one recipient: the club chooses the positions; a recipient chooses how, not whether.
- A summary for a day the worker was down: each run covers the previous day only.
- Notifications other than email.

## Assumptions

- Positions are named rather than stored by ID, as `auth.strongSignIn` names them, so the default can be the Treasurer; renaming a position means choosing it again.
- A payment counts on the day and in the 24 hours it was recorded (`created_at`), not the day it says it was paid, so a manual payment entered late is still announced and each payment is in exactly one summary.
- The summary goes out at 07:05 club time, before the renewal emails at 09:05.
- The amount in the emails is the gross; the fee and net are on the payment list.
- Someone who switches between an email per payment and the daily summary can hear about a payment from the last day twice, once each way. Claims are per payment or per date, and the overlap is at most one day, so it isn't worth a cross-check.
- The summary's 07:05 follows the time zone the worker read when it scheduled the club; after a time zone change it moves at the next worker start, as the renewal emails do. The day it covers is always worked out in the current time zone.
- "Today" for position terms is the database's date, as everywhere positions are counted; the summary's day is the club's calendar date.

## Open questions

None.
