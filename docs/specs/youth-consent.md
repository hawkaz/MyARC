# Youth members and parental consent

Requirements: P1-20
Issue: #129

## The job

When a club accepts members under 13, a parent or guardian gives consent from an emailed link before the club's join form collects any personal data about the child, following the US children's online privacy rule (COPPA) as this spec understands it.

## Who uses it

The public: applicants, and the parent or guardian of an applicant under 13. Membership managers (`membership.manage`) switch youth membership on. Approvers see that an application came with consent (#128).

## The rule this follows

The Children's Online Privacy Protection Rule, 16 CFR Part 312 ("COPPA"), as amended in 2025. The parts this design relies on:

- **312.2, personal information:** a child's name, address, email, phone and similar identifiers are personal information. The design treats every field of the join form (name, email, call sign, license details, household members, the club's questions) as personal information.
- **312.5(a)(1), verifiable parental consent:** an operator obtains verifiable parental consent before any collection of personal information from a child under 13.
- **312.5(b)(2), the methods of consent, and the "email plus" method (one of its numbered methods):** an operator that uses a child's information only internally and doesn't disclose it may use an email to the parent coupled with an additional step that gives assurance the person consenting is the parent, such as a confirmatory email to the parent after consent is received. A club keeps applications to itself, so MyARC uses email plus: the consent link, then a confirmation email to the guardian after consent that says how to withdraw it.
- **312.5(c)(1), collecting the parent's contact details to ask for consent:** an operator may collect the parent's online contact information (and the child's name or online contact information) for the sole purpose of giving notice and obtaining consent, and must delete it if consent isn't obtained within a reasonable time. MyARC collects only the guardian's name and email address. It also keeps the child's date of birth, to decide the age and so whether consent is needed; as recalled, 312.5(c)(1) doesn't itself name a date of birth, so this rests on the date of birth being an age screen rather than an identifier. All three are deleted when consent isn't given within 7 days.
- **312.4(b) and (c)(1), direct notice:** the email to the guardian says that the club collected their contact details to ask for consent, what the application will collect and why, that the club doesn't share it, that nothing more is collected without consent, and that the details are deleted if consent isn't given, with a link to the consent page and how to contact the club.
- **312.6, a parent's rights:** a parent can review the child's information, withdraw consent and have it deleted. The confirmation email tells the guardian to contact the club for these; the club's officers do it with the member screens.

**What was checked against the text.** This environment couldn't reach ecfr.gov, law.cornell.edu, govinfo.gov or ftc.gov, so none of the sections above were read against the published rule while writing this spec. They are written from the rule as it was known up to mid-2026, including the 2025 amendments (published April 2025, compliance required from April 2026). Before a club relies on this, a person should check 312.4(c)(1), 312.5(b)(2) and 312.5(c)(1) against the current text at ecfr.gov, in particular the exact wording of the email plus condition, what a direct notice must hold, and (312.2) whether a date of birth kept with the guardian's contact details counts as personal information collected before consent.

**Whether the rule applies.** COPPA covers operators of commercial websites and online services; many amateur radio clubs are nonprofits and may not be covered. MyARC follows the rule anyway, since a club can't easily tell and the cost is small. This isn't legal advice, and the admin screen says so.

## Design

- **Setting:** `membership.youth` (boolean, default `false`), on the Youth membership screen (`/admin/membership/youth`) for people with `membership.manage`. Off, the join form asks no date of birth and nothing below happens.
- **Age screen:** with youth membership on, the join form's first step asks only the applicant's date of birth, with neutral wording that doesn't hint at an age that avoids the consent step. The server works out the age on the club's date (`clubDate` in `club.timeZone`). 13 or over: the form goes on as before and the date of birth isn't stored. Under 13: the form asks only for the parent or guardian's name and email and sends the consent request.
- **`youth_consent`** holds one request: `club_id`, the club policy, `date_of_birth`, `guardian_name`, `guardian_email`, `token_hash` (unique), `expires_at`, `consented_at` (null until consent), `used_at` (null until the application is sent) and `created_at`. Nothing else about the child is stored before consent.
- **The link** follows the renewal link pattern (docs/specs/renewal-links.md): a token of 32 random bytes in base64url, stored only as its SHA-256 hash, at `{club.address}/join/consent/{token}`. Opening the page changes nothing (email scanners open links); consent is a button press.
- **Lifetimes:** a request expires 7 days after it's made. Consent moves `expires_at` to 30 days after consent, so the family has time to fill in the form. Sending the application uses the link up. A daily job deletes every request past its `expires_at` that no application holds, which removes the date of birth and the guardian's details (312.5(c)(1)).
- **Consent page:** with a working, unconsented link it shows the notice (what will be collected, why, that it isn't shared, how to withdraw), a "I'm this child's parent or legal guardian" checkbox and "Give consent". After consent, or opening a consented link, it shows the rest of the application: the join form without the date of birth step. The sent application carries `application.youth_consent_id`.
- **Who gave consent and when:** `guardian_name`, `guardian_email` and `consented_at` on the row, and the audit entries.
- **Audit:** `youthConsent.request` (actor `applicant`) when a request is made, `youthConsent.give` (actor `guardian`) on consent, both on the request's ID with no personal data in `before` or `after`; the application's own audit and events show it was sent. The job's deletions are audited as `youthConsent.expire` with the count.
- **How to contact the club:** the emails and the consent page give the address the club's email comes from (`email.from`), or the club's web address when it has none.
- **Emails:** `youthConsentRequest` to the guardian with the link and the notice; `youthConsentGiven` to the guardian after consent, confirming it and saying how to withdraw (the email plus step). Without email set up, a request can't be sent, so the form says the club can't take applications for members under 13 online.
- **Server checks:** with youth membership on, `sendApplication` refuses an application without a date of birth, and one whose date of birth is under 13 unless it brings a consented, unused, unexpired link; the date of birth then comes from the link, not the browser.
- **Export:** `youth_consent` is in the full data export without `token_hash`.

## Acceptance criteria

### Consent requests (part 1)

1. A `youth_consent` table has the columns above, `clubIdColumn()` and `clubPolicy()`, and `application` has `youth_consent_id` (same club). Both are in the full data export with plain-word headers, without `token_hash`.
2. `isUnder13(dateOfBirth, today)` is true until the 13th birthday and false from it; a person born on 29 February turns 13 on 1 March in a common year. `parseDateOfBirth` refuses text that isn't a real date, a date after today and one more than 120 years ago.
3. `createConsentRequest(tx, { dateOfBirth, guardianName, guardianEmail }, now)` stores a request that expires 7 days later and returns its token; the table holds only the token's hash. It refuses a guardian name that's empty or over 200 characters, an email that isn't one, and a date of birth of someone 13 or over. It's audited as `youthConsent.request` with no personal data.
4. `findConsentRequest(tx, token, now)` returns the request for a working link and null for a token that matches nothing, one changed by a character, an expired or used link, and another club's link.
5. `giveConsent(tx, token, now)` sets `consented_at`, moves `expires_at` to 30 days later and is audited as `youthConsent.give` by `guardian`; giving consent again changes nothing.
6. `deleteExpiredConsentRequests(tx, now)` deletes the requests past `expires_at` that no application holds, keeps the others, and audits the count.

### Setting and screen (part 2)

7. `membership.youth` is off by default; people with `membership.manage` switch it on and off on `/admin/membership/youth` (others get no menu item and a not-found page), which explains what it does and that the club should check whether COPPA applies; the change is audited.
8. The daily job (`youth-consent.expire`, 03:40 UTC) deletes expired requests for every club, with youth membership on or off.

### Join form (parts 3 and 4)

9. With youth membership off, `/join` asks no date of birth (join-form criterion 7 still holds).
10. With it on, the first step asks the date of birth; 13 or over goes on to the usual steps.
11. Under 13, the next step asks only the guardian's name and email; sending it stores the request and emails `youthConsentRequest` to the guardian, and the page says the guardian has been emailed, without collecting anything else.
12. `/join/consent/{token}` with a working link shows the notice and "Give consent", which needs the checkbox; consent emails `youthConsentGiven` and opens the rest of the application. A link that doesn't work says so and names nobody.
13. The application sent from that page is stored with `youth_consent_id` and uses the link up; `sendApplication` refuses an under-13 date of birth without a consented link, and a missing date of birth when youth membership is on.
14. All interface text comes from `messages/en-US.json`; the screens use only `src/ui` components, work by keyboard alone and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Join page, date of birth step:** heading "Your date of birth", one date field, Continue. Error: next to the field and in the summary.
- **Join page, guardian step (under 13):** why the club asks, guardian's name and email, "Email my parent or guardian". Loading: busy button. Error: summary. Success: "We've emailed your parent or guardian" naming the address. With no email set up: an alert that the club can't take applications for members under 13 online.
- **Consent page:** the notice, the checkbox, "Give consent". Loading: busy button. Error: checkbox not ticked; the link stopped working. Success: the consent confirmed, and the application form below. Refused link: "This link can't be used" (expired, used or copied wrongly) and how to start again.
- **Youth membership settings:** the explanation and the COPPA note, a checkbox, "Save youth membership", and the saved result (on or off) or a failure.

## Settings

- `membership.youth`: whether the club accepts members under 13 with parental consent. Default `false`.

## Out of scope

- Age-based membership types or prices; the date of birth of applicants 13 or over isn't stored.
- A screen for a guardian to review or withdraw consent; the guardian contacts the club (312.6), and officers use the member screens.
- Consent methods other than email plus, such as a signed form, a payment card or a video call (312.5(b)(2)); a club that discloses members' information to others would need one.
- Household members under 13 on someone else's application: the household member's age isn't asked.
- Stopping a child from going back and entering an older date of birth; the form keeps no record of a refused age.

## Assumptions

- Four pull requests of about 400 lines: the table and library; the setting, its screen and the daily deletion; the date of birth and guardian steps of the form; the consent page and sending the application with consent. Only the last closes the issue.
- Email plus is the consent method, because clubs keep applications to themselves; the confirmation email after consent is its additional step.
- "A reasonable time" is 7 days to consent and 30 days after consent to send the application; both are fixed in code.
- The age is worked out on the club's date, not the visitor's.
- The guardian's email may be the address the application is later sent with.
- Requests used by an application are kept with it as the record of consent, as long as the application is.
- The date of birth and guardian steps have no step numbers: they are a short gate before the form, and the date of birth decides which steps follow. The form's own steps are numbered as before.
- The date of birth is checked again on the server when the application is sent, so a hand-made request can't skip it; a refusal there (`dateOfBirth`) shows the form's "load this page again" failure, since the gate already checked it.
- Without email set up, the guardian step's request is deleted again at once and the form says the club can't take applications for members under 13 online.
- Consent isn't recorded while the club has no email set up, since the confirmation email is the "plus" of email plus; the page says so. Two presses at once record and confirm consent once.
- Asking for consent counts towards the form's hourly limit per address, and has the same hidden field and timing checks.
- The notice says the club doesn't sell the information and shares it only with its members as its roster settings allow and with its email and payment services. Whether that sharing fits the email plus condition (no disclosure) is one of the points to check against the rule. A club that shows its roster's names publicly (docs/specs/roster.md) would show a member under 13 there too; keeping members under 13 off a public roster is left for a later issue, and a club that shares its roster publicly should check that against the rule.
