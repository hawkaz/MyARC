# Renewal reminders, grace period and lapse

Requirements: P1-11
Issue: #139

## The job

Remind members before their term expires, keep them in good standing through the club's grace period, then lapse them with a notice, and stop all of it as soon as they pay, so nobody chases renewals by hand.

## Who uses it

Members (they get the emails); the membership manager, who sets the intervals, grace period and lapse notice text; the worker, which runs the daily job; the payment webhooks (#130), which record a renewal payment.

## Design

- **Expiring term:** a term with an `end_date` whose status is `active` or `grace`. Terms that never expire get no reminders and never lapse.
- **Renewed:** a term is renewed when the same person has a later term (status `pending`, `active` or `grace`, starting after the term's `end_date`) of any type. A renewed term gets no more reminders and is never moved to grace or lapsed.
- **Paying for a renewal:** a payment with purpose `renewal` and `purpose_id` the expiring term's ID. When a verified webhook records one (in the same transaction, as applications are routed), `renewTerm` creates the next term for the person on the same type: `active`, joining the day after the old term expires, or on the club's date when the old term has lapsed. The old term, if in grace, goes back to `active`. A payment that is less than the next term's price (gross less refunds of the term's renewal payments), names a term the club doesn't have, or a type that is retired, is still recorded but renews nothing; the treasurer sees it. The checkout that takes the payment is #140.
- **The club's date** is `clubDate(now, club.timeZone)`; every comparison below uses dates, not times.
- **Grace and lapse:** the day after a term's expiry date it moves from `active` to `grace`; the day after its expiry date plus `renewals.graceDays` it moves to `lapsed` (straight from `active` when the grace period is 0 days or the job didn't run meanwhile). Moves use `setMembershipTermStatus` with actor `system`, so each is audited as `membershipTerm.status`.
- **Reminders:** for an expiring term not renewed, on or before its expiry date, the due reminder is the smallest interval `d` in `renewals.reminderDays` with today ≥ expiry − `d`. It is sent once per term and interval. A term that comes into view late (imported 10 days before expiry with intervals 30, 14 and 3) gets the 14-day reminder, not the 30-day one as well.
- **Lapse notice:** sent once to a lapsed term's person, up to 7 days after the lapse date, with the club's `renewals.lapseNotice` text.
- **Sent once:** each email is claimed by a row in `renewal_notice` (term, kind, interval), unique per term, kind and interval, inserted in its own committed transaction before the email is queued and deleted only if the email couldn't be queued. Two runs at once, or a run repeated, can't send one twice.

## Acceptance criteria

### Settings, table and renewals by payment (part 1)

1. Settings `renewals.reminderDays` (1 to 6 distinct whole numbers from 1 to 365; default 30, 14 and 3), `renewals.graceDays` (0 to 365; default 30) and `renewals.lapseNotice` (plain text up to 2,000 characters; default empty) exist and reject other values.
2. A `renewal_notice` table has `club_id`, the club policy, `membership_term_id` (same club), `kind` (`reminder` or `lapse`), `days_before` (1 to 365 for a reminder, null for a lapse notice) and `sent_at`. The database rejects an unknown kind, a reminder without days, a lapse notice with days, and a second row for the same term, kind and days.
3. `renewal_notice` is in the full data export with plain-word headers.
4. `updateTermStatuses(tx, today)` moves each expiring, not renewed term of the club to `grace` or `lapsed` as the design says, audited as `membershipTerm.status` by `system`, and returns the IDs it lapsed. Running it twice on the same day changes nothing the second time. A renewed term, a term that never expires and another club's terms are left alone.
5. A verified payment with purpose `renewal` for a term, of at least the next term's price, creates the next term (`active`, starting the day after the old expiry date; on the club's date for a lapsed term) and moves a term in grace back to `active`, all audited, in the webhook's transaction. A replayed webhook, a second payment, a payment that falls short, an unknown term or a retired type creates no term, and the payment is still recorded.

### The daily job and emails (part 2)

6. The `renewals.daily` job, for the club: updates statuses (criterion 4), then sends each due reminder (template `renewalReminder`: the person's name, the club's name, the type, the expiry date and the days left) and each due lapse notice (template `renewalLapsed`, with the club's text), each once, to the term's person when they have an email address. Running it twice, or two runs at once, sends nothing twice (proven by a test).
7. A payment received at any point stops further reminders: a term paid for between its 30-day and 14-day reminders gets no 14-day reminder and is never moved to grace or lapsed (proven by a test).
8. Each email sent is audited as `renewal.reminder` or `renewal.lapseNotice` on the term (no addresses in the entry). While the membership module is off, nothing is moved or sent; while the club's email isn't set up, statuses still move and emails wait for a later run within their window.
9. The worker schedules `renewals.daily` for every club at 09:05 in the club's time zone, the way it schedules approver emails; each run shows on the jobs status page.

### Settings screen (part 3)

10. `/admin/membership/renewals` (menu: Renewals, permission `membership.manage`) has a form with the reminder intervals (days before expiry, comma-separated), the grace period in days and the lapse notice text. Saving validates each field, says which is wrong and links to it from an error summary, and writes each changed setting with its audit entry.
11. All interface text comes from `messages/en-US.json`; the screen uses only `src/ui` components, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Renewals settings:** three fields and Save; success alert after saving; error summary linking to each wrong field; a 404 without the permission. No empty or loading states: the settings always have values.

## Settings

| Key | Value | Default |
| --- | --- | --- |
| `renewals.reminderDays` | Days before expiry to send a reminder, 1 to 6 numbers from 1 to 365 | `[30, 14, 3]` |
| `renewals.graceDays` | Days after expiry in grace before the term lapses, 0 to 365 | `30` |
| `renewals.lapseNotice` | The club's text in the lapse notice, up to 2,000 characters | empty |

## Out of scope

- One-click renewal links and the renewal checkout (#140). Until then reminders say to contact the club or pay at a meeting, and a renewal payment comes only from a processor checkout #140 starts.
- Recording Zelle, cash and check renewals by hand (P1-08's recording screen): it will call `renewTerm` as the webhook does.
- Activating `pending` terms on their start date, and renewing a household as one payment.
- Reminders by anything but email.

## Assumptions

- Three pull requests: settings, table and renewals by payment; the daily job and emails; the settings screen. Only the last closes the issue.
- A renewal payment's `purpose_id` is the expiring term's ID; #140's checkout sets it.
- The renewal term is `active` from payment, not `pending` until it starts, so "current" (active or grace) never has a gap and no job has to activate it; the person counts once.
- A payment renews only when the gross paid less refunds for that term reaches the next term's price, so a partial payment is left to the treasurer; any later term, however made, counts as renewed.
- Reminders and the lapse notice go to every term's own person with an email address, household members included; a household is renewed term by term.
- The lapse notice is sent up to 7 days after the lapse date, so email set up a few days late still sends it, but terms lapsed long ago (such as imported ones) get none.
- The daily run is at 09:05 in the club's time zone as read when the worker starts; a later time zone change takes effect at the next worker start.
- "Before expiry" counts to and including the expiry date; a term expiring today with a 3-day interval gets its 3-day reminder today if it hasn't had it.
- An email is audited after it is queued, in its own transaction, so a club without email set up gets no audit entries for emails that never went out; if that one write fails after the email is queued, the email goes unaudited rather than being sent twice.
- The lapse notice window is worked out from the grace period as set on the day of the run, so changing the grace period moves the window for terms already lapsed.
- The jobs status page names the job "Send renewal reminders and lapse members".
- Reminder intervals are stored sorted from largest to smallest, without repeats.

## Open questions

None.
