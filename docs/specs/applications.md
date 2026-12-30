# Applications and club-defined fields

Requirements: P1-03, P1-05
Issue: #126

## The job

Store membership applications, with the extra questions each club asks per membership type, and track every application's status and messages, so the public form (#127) and approvals (#128) share one model.

## Who uses it

Contributors writing the public form (#127) and the approvals queue and status page (#128). Through them, applicants (the public) and approvers. The membership manager (`membership.manage`) defines the extra fields in an admin screen.

## Acceptance criteria

### Club-defined fields (part 1)

1. An `application_field` table exists with `club_id` and the club policy, and columns `membership_type_id` (a type in the same club), `label` (1 to 200 characters), `help_text` (up to 500, empty by default), `kind` (`text`, `choice`, `yes_no` or `date`), `choices` (a JSON array of strings, empty unless the kind is `choice`), `required` (boolean), `position` (integer, the order on the form), `retired_at`, `created_at` and `updated_at`. The database rejects an unknown kind and a type from another club.
2. `createApplicationField(tx, actor, typeId, input)`, `updateApplicationField(tx, actor, id, changes)`, `retireApplicationField(tx, actor, id)` and `moveApplicationField(tx, actor, id, "up" | "down")` validate their input, change rows in the caller's `withClub` transaction and write `applicationField.create`, `.update`, `.retire` and `.move` audit entries (target type `application_field`) with the values before and after. A choice field has 2 to 50 distinct choices of 1 to 200 characters each; other kinds have none. So that answers already given stay valid, a field's kind can't change and a choice can be added but not removed or changed (`kind:fixed`, `choices:removed`); retire the field and add a new one instead. A move audits both fields that swap places. Invalid input throws `ApplicationFieldError` naming the field and a code, and nothing is written. A retired field, or a field of a retired type, can't be changed.
3. `listApplicationFields(tx, typeId, { includeRetired })` returns a type's fields in form order; offered fields only by default.
### Applications and their status (part 2)

4. `checkAnswers(fields, answers, { complete })` is a pure function that returns the answers keyed by field ID with each value normalised (text trimmed; `yes_no` a boolean; `date` a valid `YYYY-MM-DD`; `choice` one of the choices), or a list of `{ fieldId, code }` problems. Unknown field IDs are dropped. With `complete`, every required field must be answered.

5. An `application` table exists with `club_id` and the club policy, and columns `membership_type_id` (same club), `status`, `name`, `email`, `call_sign`, `license_class`, `license_expires_on`, `license_lookup` (`found`, `not_found` or null when no call sign was given, so #127 can note an unknown call sign for the approver), `answers` (JSON object keyed by field ID), `price_cents` (the amount due, from the type's term rules when the application is submitted, so a later price change doesn't change it), `submitted_at`, `decided_at`, `created_at` and `updated_at`. The database rejects an unknown status.
6. An `application_event` table holds the status history and messages: `application_id` (same club), `actor`, `from_status`, `to_status` (both null for a message alone), `message` (empty when none), `from_applicant` (boolean) and `created_at`. Rows are never changed or deleted: a trigger rejects UPDATE, DELETE and TRUNCATE.
7. `createApplication(tx, actor, input, { fromApplicant })` stores a draft and records a `null → draft` event; `updateApplication(tx, actor, id, changes)` changes a draft or an application that needs information and writes an `application.update` audit entry naming the changed details (not their values); `submitApplication(tx, actor, id, { message })` checks the answers are complete for the type's offered fields, sets `price_cents` and moves a draft, or an application that needs information (with the applicant's answer as an optional message), to `submitted`. It refuses a retired type (`membershipTypeId:retired`); `createApplication` does too.
8. `changeApplicationStatus(tx, actor, id, to, { message, fromApplicant })` allows only the transitions below and throws `ApplicationError` (`status:notAllowed`) for any other. `addApplicationMessage(tx, actor, id, { message, fromApplicant })` adds a message without changing the status. Moving to `needs_information` or `rejected` needs a message.
9. Every status change and every message writes an `application_event` row and an audit entry (`application.status` or `application.message`, target type `application`) in the same transaction.
10. `getApplication(tx, id)`, `listApplications(tx, { status })` and `applicationHistory(tx, id)` read applications and their events in the club only; another club's application is not returned or changed.
11. `application_field`, `application` and `application_event` are in the full data export (#32), with a plain-word header for each new column.

### Field editor screen (part 3)

12. `/admin/application-fields` (menu: Application questions, in the officers group) lets a person with `membership.manage` choose one of the club's offered membership types (`?type=<id>`, the first type by default), see its extra fields in form order, and add, edit (`&edit=<field id>`), move up or down and retire a field; retiring asks first in a dialog that names the field. Anyone without the permission gets a 404, as other admin screens do.
13. The screen uses only `src/ui` components and messages from `messages/en-US.json`, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Statuses and transitions

| Status | Meaning |
| --- | --- |
| `draft` | Being filled in; nobody at the club sees it yet. |
| `submitted` | Sent by the applicant; the app decides where it goes next. |
| `waiting_for_payment` | The type has a price and the payment hasn't arrived. |
| `waiting_for_approval` | Complete and paid (or free); waiting for an approver. |
| `needs_information` | An approver asked a question; the applicant can change the application and answer. |
| `approved` | Final. #128 creates the person, term and household. |
| `rejected` | Final. |

| From | To |
| --- | --- |
| (none) | `draft` |
| `draft` | `submitted` |
| `submitted` | `waiting_for_payment`, `waiting_for_approval`, `needs_information`, `approved`, `rejected` |
| `waiting_for_payment` | `waiting_for_approval`, `needs_information`, `approved`, `rejected` |
| `waiting_for_approval` | `needs_information`, `approved`, `rejected` |
| `needs_information` | `submitted`, `rejected` |
| `approved`, `rejected` | none |

`approved` straight from `submitted` or `waiting_for_payment` is for automatic approval (#128) once nothing is outstanding. The answer to a request for information goes through `submitApplication`, which checks the answers again and moves the application back to `submitted`, so #128 routes it again. `from_applicant` is set by the caller, since a signed-in applicant's actor is a person ID. An application already submitted when its type is retired can still be decided: retired types stay on terms. This issue enforces the table; deciding which allowed move to make (payment received, approval mode) is #128's.

## Screens and states

Part 3 only: the field editor. Empty states: no membership types yet (add one first, with a link to the membership types screen), and a type with no extra questions yet, with the add form below. Error: a summary linking to the field, and the message next to the input; a lost permission or a field that went away says nothing was changed. Success: a status message after adding, saving, moving or retiring. Loading: the signed-in shell's. Retired types aren't listed, so their fields can't change.

## Settings

None new. Field definitions are data in `application_field`, per club.

## Out of scope

- The public form, call sign lookup, confirmation email and spam protection (#127).
- Approval modes, the queue, the status page, emails to approvers and creating the person and term (#128).
- Household members on an application: docs/specs/application-household-members.md (#206) stores them, prices them into `price_cents`, adds them to the join form (#127) and creates them in the household on approval (#128, #122).
- Linking a payment: a payment points at its application through `purpose_type = 'application'` and `purpose_id` (payments-core).
- Deleting fields or applications, and fields shared by every type.

## Assumptions

- Applicant details are only what P1-03 and approval need: name, email, call sign, license class and license expiry. Anything else a club wants (phone, address) is a club-defined field, so a club asks only for what it uses. No date of birth (#127).
- Fields belong to one membership type; a club with the same question on two types adds it to each.
- Answers are stored by field ID. A retired field stays, so old answers keep their question, and an edit or resubmission keeps an answer to a field retired in the meantime; a changed label applies to old answers too, so change the meaning of a question by retiring it and adding a new one.
- A text answer is up to 2,000 characters. An unanswered optional field is left out of `answers`.
- `position` is a plain integer; moving swaps two neighbours. New fields go last.
- Events record the actor (a person ID, `applicant` for the signed-out applicant, or `system`) and a message up to 5,000 characters. Messages are stored in the event and the audit entry records the event's ID, not the message text, to keep personal data out of the hash chain.
- Like membership types, every function takes the caller's `withClub` transaction and an actor.
- The field editor is its own page in the officers menu, not part of the membership types screen (#121), so it doesn't wait for that screen; #121 can link to `/admin/application-fields?type=<id>`.
- Choices are typed one per text field, with a button to add another; a choice not yet saved can be removed.
