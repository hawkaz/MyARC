# Approval modes and the approvals queue

Requirements: P1-04, P1-05
Issue: #128

## The job

Route each submitted application to payment, to an approver or straight to approval, and let approvers approve, reject or ask the applicant for more information, so a new member gets a person, a term and a household without anyone typing them in again.

## Who uses it

Approvers (anyone holding the new `membership.approve` permission), applicants (the public, through a link to their status page) and, without a screen, the payment webhooks that mark an application paid.

## Acceptance criteria

### Approval mode, routing and approval (part 1)

1. `membership_type` has an `approval_mode` column, `manual` (the default) or `automatic`; the database rejects any other value. `createMembershipType` and `updateMembershipType` take `approvalMode` and reject an unknown one (`approvalMode:unknown`).
2. The `membership.approve` permission exists ("Approve, reject and answer applications"). The administrator and membership manager default roles have it, in new clubs and, through the migration, in existing ones.
3. `applicationPaidCents(tx, id)` returns what has been paid for an application: the gross amount of payments whose `purpose_type` is `application` and `purpose_id` is the application's ID, less their refunds.
4. `routeApplication(tx, actor, id)` moves an application that is `submitted` or `waiting_for_payment`: to `waiting_for_payment` (from `submitted`) while the amount paid is less than `price_cents`; otherwise, for a manual type, to `waiting_for_approval`; for an automatic type, it approves the application as in 5 with actor `system`. Any other status is left alone. It returns the status the application ends in.
5. `approveApplication(tx, actor, id, { message })` approves an application that is `submitted`, `waiting_for_payment` or `waiting_for_approval` and, in the same transaction: creates a person with the application's name and email; gives the person a member record with the call sign, license expiry and, when it names an FCC class, the license class (no record when the application has none of these); creates a household with the person as primary member when the type allows households; adds an `active` term of the type starting on today's date in the club's time zone; and stores the person's ID on the application (`person_id`, audited as `application.update`). Each of those writes its own audit entry, as the functions from #122 and #123 already do.
6. Approval fails, and changes nothing, when the call sign is already another person's (`callSign:taken`) or the type is retired (`membershipTypeId:retired`). In those cases automatic approval leaves the application `waiting_for_approval` for a person to decide.
7. When a webhook records a payment whose purpose is an application, `routeApplication` runs in the same transaction, so a payment that completes an application moves it on (to approval, or approves it).
8. `application.person_id` (same club) and `application.approvers_notified_at` are in the full data export with plain-word headers; `membership_type.approval_mode` too.

### Emails and the status link (part 2)

9. `applicationStatusKey(clubId, id)` returns an HMAC of the club and application IDs with a key derived from the master key (purpose `myarc:application-status`); `applicationStatusUrl(clubId, id)` returns `/join/status/<id>?key=<key>` on the club's address. `checkApplicationStatusKey` compares in constant time. Nothing is stored, so every email can carry the link and #127's confirmation email uses the same function.
10. The `application.notify-approvers` job sends one email (template `applicationWaiting`) to each person who holds `membership.approve` and has an email address, one email per person, for each application in `waiting_for_approval` whose `approvers_notified_at` is null, then sets it. The worker runs it every 2 minutes, so approvers hear within a couple of minutes whether the application got there through the form, an approver or a payment webhook; while the membership module is off, the club has no email set up, or no approver has an address, applications wait unannounced and go out once there is. Each application is marked in its own committed transaction before its emails are queued, and unmarked only if none could be queued, so it is never announced twice. Each club has its own schedule for the job (keyed by club ID, so one club's schedule never replaces another's). The worker prints "Worker started" without waiting for them: it writes the clubs' schedules in the background, then looks each minute for clubs it hasn't scheduled yet, which covers a worker started before the install and a club added later (#219). The worker test starts it against a database with 5,000 clubs and checks it says it started before scheduling them and then schedules all 5,000; the job queue test checks that each club's schedule is stored apart and replaces only that club's.
11. `notifyApplicant(clubId, id, notice)`, called after the change it reports has committed, emails the applicant the status link with the template for the notice (`applicationNeedsInformation`, `applicationMessage`, `applicationApproved` or `applicationRejected`); the queue screen (part 3) calls it when an approver asks for information, sends a message, approves or rejects. It sends nothing, and says so, while the club has no email set up.

### Approvals queue and an application's page (part 3); decisions (part 4)

12. Part 3: `/membership/approvals` (menu: Approvals, in the officers group, permission `membership.approve`) lists the club's applications waiting for approval, needing information or waiting for payment, oldest submitted first: the name (a link to the application), call sign and type in one column, and the status with the submitted date in the other, so a phone shows both. Anyone without the permission gets a 404; in part 4, a decision refused because the permission went away lands here with "Nothing was changed" and no list.
13. Part 3: `/membership/approvals/<id>` shows the application's details and answers, the license lookup note for an unknown call sign, the amount due and paid, and the history of status changes and messages (who: the applicant, the club, or MyARC for automatic routing); the payment row only when something is due, and the FCC note only until the application is decided. Part 4 adds the decision: it offers a message field and Approve application (the primary action), Ask for more information (message required), Send message (message required) and, set apart and confirmed in a dialog naming the applicant, Reject application (message required; the dialog opens only once there is a message). While the application needs information, only Send message and Reject are offered, as the transition table allows. A decided application shows the decision, a link to the new member, and no actions. Refusals (`message:required`, `callSign:taken`, `membershipTypeId:retired`, a status that changed meanwhile) say nothing was changed; a missing or long message links to the message field, which only then is marked invalid. A message can't be sent to a draft or decided application. After each action the applicant is emailed (criterion 11), and the page says so, says the club's email isn't set up, or says the email couldn't be sent just now.
14. Part 4: the membership types form has the approval mode as a choice of two.

### Status page (part 5)

15. `/join/status/<id>?key=<key>` shows the applicant the status in plain words, the amount due when payment is outstanding, and the messages from the club and from them, newest last. A wrong or missing key, a key for another application, an unknown application or a draft gets a 404. The page asks browsers to send no referrer, so the key stays out of other sites' logs.
16. When the status is `needs_information`, the page has a form to answer: the message is required, and sending it submits the application again (`submitApplication` with the message, `fromApplicant: true`, actor `applicant`) and routes it.
17. Part 4: `TextField` in `src/ui` takes `multiline` for a resizable text area of five lines, documented in the design system.
18. Every screen uses only `src/ui` components and messages from `messages/en-US.json`, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Queue:** empty state "No applications are waiting. New applications show up here when someone applies." No streamed loading state, so not found keeps its 404 status (as on the membership types screen).
- **Application:** success messages after each action; an error summary linking to the message field; a lost permission says nothing was changed.
- **Status page:** signed-out, with the club's branding as on the sign-in page; success message after an answer is sent.

## Settings

None new. The approval mode is a column of the membership type, as the type's other rules are.

## Out of scope

- Household members on the application form: #206 adds them (docs/specs/application-household-members.md), and approval then adds each to the household with a term under their rule; this issue created the household with the primary member only.
- Recording manual payments (P1-08) and taking payment from the status page: they call `routeApplication` once they exist.
- Matching an applicant to an existing person (a returning member). Approval refuses a call sign that is already on file, and the approver sorts it out.
- The public form itself (#127): after `submitApplication` it calls `routeApplication` in the same transaction and puts `applicationStatusUrl` in the confirmation email.
- New tables. The new columns are on `membership_type` and `application`, which are already exported.

## Assumptions

- The person, record, household and term are created only on approval, not on submission, so a rejected applicant leaves nothing behind but the application.
- The term is `active` from approval, because routing approves only paid (or free) applications or an approver decides.
- "Paid" compares gross payments less refunds to `price_cents`, in cents, ignoring currency, since a club takes one currency.
- An application's license class is free text from the form; it goes to the member record only when it is an FCC class code or name (Technician, General, Amateur Extra or Extra, Advanced, Novice, Technician Plus).
- An approver can approve an application still waiting for payment (for example cash at a meeting before P1-08), as the transition table from #126 allows.
- Approval of an application whose type was retired fails rather than adding a term to a retired type, which `createMembershipTerm` (#122) refuses; the approver can reject it or ask the applicant to choose another type.
- The status link is an HMAC, not a stored token, so it can't be revoked; it shows only the application's own status and messages.
- Approver emails name the applicant and type and link to the queue; they don't include answers, so personal details stay in the app. Applicant emails don't include the club's message either: it is read on the status page, behind the link.
- Approvers are people granted `membership.approve` directly or through a position they hold today; committee grants count once committees exist.
- The approver job is a 2-minute schedule rather than a job queued after each change, because routing runs inside other transactions (such as a payment webhook) and a schedule can't be lost when one rolls back.
- Per-club schedules are written in the background after start rather than in one statement, because pg-boss writes one schedule per call and the job queue is the only code that reaches pg-boss (ADR 0015); any per-club schedule (such as renewal reminders) joins by adding itself to `clubSchedules` in `src/worker/club-schedules.ts`.
- On its first per-club schedule write for a job name, the worker removes that name's schedule without a key, left from before #219.
