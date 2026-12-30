# My membership: members manage their own details

Requirements: P1-13
Issue: #141

## The job

A signed-in member sees their terms, household, roster privacy choices and payment history in one place, and changes their own details and their household's, with the changes the club marks as reviewed waiting for the membership manager.

## Who uses it

- Every signed-in person with a person record: sees their own My membership page and changes their own details.
- A primary member: also changes the details of the other current members of their household.
- The membership manager (`membership.manage`): chooses which details are reviewed, and approves or rejects queued changes.

## The model

- **Details a member changes**: name, phone, address and call sign. Name is on `person` (and its sign-in user's name, which mirrors it), phone and address on `person` (as `updateMemberContact` writes them), call sign on `member_record` (as `updateMemberRecord` writes it).
- **Who a person may change**: themselves, and, when they are the current primary member of a household, its other current members. Never anyone else.
- **Reviewed details**: the `membership.reviewedFields` setting lists which of the four details wait for review. Default: name and call sign.
- **`member_change`**: one requested change of one detail of one person: `person_id` (whose detail), `requested_by_person_id`, `field` (`name`, `phone`, `address` or `callSign`), `old_value` and `new_value` (as it was and as requested; null is none), `status` (`pending`, `approved`, `rejected` or `withdrawn`), `decided_by_person_id`, `decided_at` and `created_at`. At most one pending change per person and detail; a new request for the same detail withdraws the earlier one.

## Acceptance criteria

1. A `member_change` table has `club_id`, the club policy and the columns in the model. The database rejects a person or requester from another club, an unknown field or status, a second pending change for the same person and field, a pending change with a decision, and a decided change without one. It is in the full data export with a plain-word header for each new column.
2. The `membership.reviewedFields` setting is a list of distinct details from name, phone, address and call sign, default `["name", "callSign"]`. `getReviewedFields(tx)` returns it; `setReviewedFields(tx, actor, fields)` saves it (audited as `setting.update`) and throws `MembershipError` `reviewedFields:invalid` for an unknown or repeated detail.
3. `selfServicePeople(tx, personId)` returns the people the person may change, themselves first and then their household's other current members by name when they are its primary member, each `{ personId, name, self }`; a person not in the club gets an empty list.
4. `changeOwnDetails(tx, actor, personId, changes)` changes any of `name`, `phone`, `address` and `callSign` of `personId` for the signed-in `actor`, and throws `MembershipError` `personId:notAllowed` when `personId` is not in `selfServicePeople(tx, actor)`, with nothing changed. It checks every value first: a name is trimmed and 1 to 200 characters (`name:required`, `name:tooLong`); phone and address as `updateMemberContact`; a call sign as `updateMemberRecord` (`callSign:invalid`). A detail that isn't reviewed is changed at once by the existing function, with the member as the audit actor. A reviewed detail whose value differs from the stored one becomes a pending `member_change` (withdrawing an earlier pending one for that detail) with a `memberChange.request` audit entry, and the stored value stays. A value equal to the stored one changes nothing. It returns `{ changed, queued }`, the details of each kind.
5. `pendingChanges(tx, personIds)` returns the pending changes of those people, and `listMemberChanges(tx)` the club's pending changes oldest first, each with the person's name and the requester's name.
6. `decideMemberChange(tx, actor, changeId, decision)` approves or rejects a pending change. Approving stores the new value through the same functions as a direct change, with the manager as the audit actor; both decisions set the status, decider and time and write a `memberChange.approve` or `memberChange.reject` audit entry with the field and values. A change that isn't pending or isn't in the club throws `MembershipError` `changeId:notPending`; an approval the value no longer passes (such as a call sign another person took meanwhile) throws the field's error and leaves the change pending.
7. Security: tests show that a member can't change another member, a household member who isn't primary can't change the primary, a primary can't change someone whose household membership was removed, and nobody can change a person of another club; in each case nothing is stored, queued or audited.
8. Cross-club isolation: another club's changes are not listed, returned or decided, and its setting doesn't apply.

9. Part 2: `/membership/me` (menu: My membership, for everyone signed in while the membership module is on) shows the signed-in person's own record: license and ARRL, contact details (email, phone and address, each with "Hidden from other members" when they hide it), terms, household and payments, the same sections as the member page, and a Roster privacy section saying what they hide, with a link to `/account/roster` (only while the directory module is on). It reads only the signed-in person's data: no address or form value chooses whose record it shows, and the page's HTML holds no other member's details beyond their household's names. With the membership module off it answers not found.
10. An end-to-end test signs in as a primary member with a term, a spouse, a payment and a hidden email, reaches the page from the menu, sees each section, and finds another member's phone, address and name nowhere in the page; another signs in as someone with no terms and sees the empty states. Both pass the axe WCAG 2.2 AA checks on phone and desktop, light and dark.

11. Part 3: My membership has a "Change my details" button and, for a primary member, a "Change details for <name>" link per other current household member. `/membership/me/edit` (with `?person=<id>` for a household member) shows Name, Phone, Address and Call sign filled from what is stored, says which details the membership manager checks first (and says so on each such field), and lists that person's changes waiting for review. It answers not found for anyone not in `selfServicePeople` of the signed-in person, and with the membership module off.
12. Saving calls `changeOwnDetails` for the signed-in person, so a forged person ID changes nothing and comes back to the member's own form saying nothing was saved. Success returns to My membership with a message naming what was saved and what was sent for review, and My membership lists changes waiting for the membership manager (with the person's name when it is a household member's). A refused value shows an error summary linking to the field and the field's error, says nothing was changed, and starts the form again from what is stored: no detail is put in the page's address.
13. End-to-end tests: a member saves a phone at once and sends a new name for review (checked in the database); a primary member changes their spouse's phone, and the spouse gets not found on the primary's form; a forged person ID and a refused call sign change and queue nothing. Both screens pass the axe WCAG 2.2 AA checks on phone and desktop, light and dark.

14. Part 4: `/membership/changes` (menu: Detail changes, in the officers group, permission `membership.manage`) lists the club's pending changes oldest first, each with the person (linked to the member page for a viewer with `membership.view`), the detail, the value saved now, the value asked for, and who asked and when. Approve saves the change with `decideMemberChange`; Reject asks first in a dialog naming the person and the detail. Both show a result above the list. An approval the value no longer passes shows the field's reason and leaves the change waiting. With nothing waiting it says so.
15. The same page's "Details to check" section has a box for each of name, phone, address and call sign, ticked from `membership.reviewedFields`; saving calls `setReviewedFields` (audited as `setting.update`) and says it was saved.
16. Anyone without `membership.manage` gets not found, and both actions change nothing for them.
17. End-to-end tests (run with the branding tests, since the setting is club-wide, and reset afterwards): the manager approves one change and rejects another through the dialog, with the names, statuses and audit entries checked in the database; the manager makes phone a detail to check (audited) and a member's phone change then waits in the queue; an approval of a call sign taken meanwhile shows why and keeps the change waiting with working buttons; a decision after losing `membership.manage` changes nothing; a manager without `directory.viewAll` sees no phone value; a member gets not found. The page passes the axe WCAG 2.2 AA checks on phone and desktop, light and dark, with the dialog open too.

## Screens and states

- **My membership** (`/membership/me`): heading, one sentence naming the person, then the member page's sections (License and ARRL, Contact, Terms, Household, Payments) and Roster privacy. Empty states as on the member page ("No terms yet", "Not in a household", no payments) and "You don't hide anything". Error: an alert with a retry. No loading file, as on the member page, so the not-found answer keeps its status.
- **Change my details** (`/membership/me/edit`): heading (naming the household member when it isn't the member), what is reviewed, waiting changes, four fields, Cancel and Save details. Error: a danger alert with the field's link. Success: back on My membership with a success alert. No loading file, so not found keeps its status.
- **Detail changes to check** (`/membership/changes`): heading, one sentence, a card per waiting change with Approve and Reject, then Details to check. Empty: "No changes are waiting." Error: a danger alert (a value that no longer passes, or a failure). Success: a success alert. No loading file, so not found keeps its status.

## Settings

- `membership.reviewedFields`: which of name, phone, address and call sign wait for the membership manager. Default: name and call sign.

## Out of scope

- Changing one's email address: it is the sign-in identity, and a change needs the new address confirmed first. Members ask the membership manager.
- Adding people to or removing people from a household, or changing its type: those change what is owed.
- Changing license class, ARRL details or terms; the FCC refresh keeps license details.
- Membership cards (#142).

## Open questions

None.

## Assumptions

- Built in four pull requests: the table, setting, functions, export and this spec first; then the My membership page; then the edit page; then the manager's queue and the setting's screen.
- The four details are the ones a member knows best and the card (#142) prints. Email is left out because it is how the member signs in.
- Name and call sign are reviewed by default because the card and the roster show them and the call sign must belong to the member; phone and address change at once by default, since only the member knows them.
- Only the primary member changes the household's other members, since the primary member pays and receives the household's notices (glossary); other household members change only themselves.
- A name change also renames the person's sign-in user, which mirrors the person's name.
- A queued change stores the value as it was, so the manager sees both; approving stores the requested value even if the stored one changed meanwhile; the owning function's audit entry (`memberName.update`, `memberContact.update` or `memberRecord.update`) shows the value it replaced.
- `decideMemberChange` doesn't check permissions, as the other membership functions don't: the queue screen (part 4) checks `membership.manage`.
- My membership shows the same sections as the member page, from the same loader and component, so the two never disagree; the member sees their own contact details whatever the roster rules say.
- The error page draws no menu, as the dashboard's doesn't: the menu reads the database too, which may be what failed.
- Payment dates keep the member page's long format ("March 1, 2026"), as on the payment list, so the two pages agree.
- License flags (P1-15) stay on the member page only: they are notes for the managers until one clears them.
- The menu lists items without a group before the grouped ones (each group's items together), so the member's My membership item doesn't split the officers group.
- The module-off case isn't covered end to end: switching the membership module off is club-wide and would disturb other specs; the page checks `isModuleOn` like the roster privacy page.
- The edit form is a plain server form; after a refused save it starts again from what is stored, as the member edit page does for phone and address, since every detail here is personal.
- The menu lists items without a group before the grouped ones (each group's items together), so the member's My membership item doesn't split the officers group.
- On the queue, a phone or address change shows its values only to a manager with `directory.viewAll`, the member page's rule for contact details; others see that the values are hidden and can still approve or reject. The default Membership manager role has `directory.viewAll`.
- The setting sits on the queue page rather than a separate admin page: the manager decides what to check where they see what arrives.
- `changeOwnDetails` takes the details as the member typed them; the caller passes only the details on its form.
