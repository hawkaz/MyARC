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

## Screens and states

Parts 2 to 4 add the screens, and their acceptance criteria are added here with them: the My membership page, the edit page for oneself and one's household, and the manager's queue with the reviewed-details setting.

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
- `changeOwnDetails` takes the details as the member typed them; the caller passes only the details on its form.
