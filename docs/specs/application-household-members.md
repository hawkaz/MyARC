# Household members on an application

Requirements: P1-01, P1-02
Issue: #206

## The job

Someone applying for a membership type that allows household members adds them on the join form, and approving the application creates the household, so a family joins in one application instead of being built by hand afterwards.

## Who uses it

Applicants (the public, on `/join`) and approvers (the approvals queue from #128). It builds on the join form (docs/specs/join-form.md), applications and approvals (docs/specs/applications.md, docs/specs/approvals.md), households and household rules (docs/specs/members-and-households.md) and paying for an application (docs/specs/application-checkout.md).

## Acceptance criteria

### Storage, price and approval (part 1)

1. An `application_household_member` table has `club_id` and the club policy, and columns `application_id` (same club), `household_rule_id` (a rule in the same club), `position` (the order on the form), `name`, `call_sign`, `license_class`, `license_expires_on`, `license_lookup` (`found`, `not_found` or null), `person_id` (same club; set on approval) and `created_at`. The database rejects an unknown lookup result. It is in the full data export.
2. `createApplication` and `updateApplication` take `householdMembers`: a list of `{ householdRuleId, name, callSign?, licenseClass?, licenseExpiresOn?, licenseLookup? }`, checked as the main applicant's details are (name 1 to 200 characters, call sign 3 to 12 letters, digits and `/`, license class up to 50, a valid expiry date). The list is refused (`ApplicationError`, field `householdMembers`, or `householdMembers.<index>.<detail>` for one member) when it isn't a list (`invalid`), the type doesn't allow households (`notAllowed`), a rule isn't one of the type's (`householdRuleId:notFound`), more members are listed under a rule than its `max_members` (`householdRuleId:full`), or a call sign is listed twice in the application, counting the main applicant's (`callSign:duplicate`). `updateApplication` replaces the list and audits `householdMembers` as a changed detail when it changes. `listApplicationHouseholdMembers(tx, applicationId)` returns them in form order.
3. `submitApplication` checks the list again and sets `price_cents` to the main applicant's term price plus each household member's rule price, each worked out with the type's term rules (prorated as the type is) on the same date.
4. `approveApplication` also creates, for each household member in form order, a person with their name (no email), a member record when the member gave a call sign, class or expiry, a place in the household under their rule (`addHouseholdMember`) and an active term (`createMembershipTerm`, which prices it by the rule), and stores the person's ID on the member's row (audited in the `application.update` entry for `personId`, as `householdPersonIds`). It refuses, changing nothing, when a member's call sign is already another person's (`householdMembers.<index>.callSign:taken`) or the type no longer allows households (`householdMembers:notAllowed`), and automatic approval then leaves the application for an approver, as for the main applicant.
5. `submitJoinApplication` sets each household member's `license_lookup` from the FCC table, as for the main applicant, and refuses a household member's license class that isn't one of the FCC names.

### Join form (part 2)

6. For a type with household rules, the join form has a "Household members" step after the applicant's details that adds a member (kind from the type's rules as a choice of one, name, optional call sign, license class and license expiry) up to the total the rules allow, and removes one; focus moves to the new member, or to Add household member after a removal. Check your answers lists each member. Each kind offered says its price and whether it votes. Leaving a member's call sign fills in their name, class and expiry from `lookupCallSign` when empty, and says so in a polite live region, as for the main applicant.
7. The household step and Check your answers show the total for the main applicant and the household members listed, as the page priced them for today with the type's term rules, updated as members are added and removed, and the confirmation for an application waiting for payment states that total.
8. Errors for a household member's detail show next to that member's field and in the summary; too many of one kind (`householdRuleId:full`) shows at the kind of each member over the rule's limit, and a refusal of the whole list (`householdMembers:notAllowed`) shows at the top of the step.

### Approvals (part 3)

9. The application's page in the approvals queue lists the household members with their kind, call sign and license details and the FCC note for an unknown call sign; the queue shows how many household members an application has. After approval each member links to their new person, and the FCC note goes. Approval refused for a household member's call sign on file or a type that stopped allowing households says so and that nothing was changed.
10. All interface text comes from `messages/en-US.json`; the screens use only `src/ui` components, work by keyboard alone and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Join form, household members step:** empty state "No household members added yet" with Add household member; each member a bordered group with a legend and Remove; the add button is replaced by a note once the rules' total is reached. Errors as for the rest of the form. The total sits above Continue and Send. Loading: Send shows it is busy, as before.
- **Application page:** a "Household members" section, absent when there are none.

## Settings

None new. Household rules are data on the membership type (#122).

## Out of scope

- A step for a type with no household rules: a type that allows households but has no rules yet takes no members, so the step isn't shown.

- Email addresses for household members: the main applicant receives every email about the application, and a member can add one on their member page later.
- Adding household members to an existing membership after approval (the member page and #145 cover that).
- Changing household members while an application needs information: the status page answers with a message only (#128); an approver can ask the applicant to apply again.
- Date of birth and youth rules (P1-20).

## Assumptions

- Remove takes a household member off the form at once, without a confirmation dialog: nothing is stored until the application is sent, so it removes a draft row rather than a record, and Add brings a row back.
- Three pull requests: storage, price and approval; the join form; the approvals page. Only the last closes the issue.
- Household members are rows of their own table rather than JSON on `application`, so each gets a foreign key to its rule and, on approval, to its person; rows of a draft are replaced on update, and stay once the application is decided.
- "Up to the type's limit" is each rule's `max_members`; the type has no total of its own.
- A household member's price is the rule's price prorated as the type's is, as `createMembershipTerm` prices their term, so the amount paid at application matches the terms created.
- Household members have no email: `person.email` is optional, and the household's emails go to the main applicant.
- A household member's call sign is checked against those on file on approval, as the main applicant's is, and must not repeat within the application.

## Open questions

None.
