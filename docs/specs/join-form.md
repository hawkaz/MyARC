# Public application form

Requirements: P1-03 (spam protection follows P0-07: no puzzle)
Issue: #127

## The job

A signed-out visitor applies for membership on the club's public join page, and entering a call sign fills in their name and license details from the FCC license data, so approvers get applications with the license already checked.

## Who uses it

The public (applicants). Approvers see the result through the approvals queue (#128).

## Acceptance criteria

### Lookup, spam protection and submission (part 1)

1. `lookupCallSign(tx, callSign)` reads `fcc_license` and returns `{ found: true, callSign, name, licenseClass, expiresOn }` for a call sign on file, with the class as its FCC name (Technician, General, Amateur Extra, Advanced, Novice, Technician Plus) or null, and `{ found: false }` for any other text. It trims and upper-cases the call sign and accepts only 3 to 12 letters, digits and `/`.
2. `joinFormToken()` returns a signed token holding the time the form was shown (HMAC with a key derived from the master key, purpose `myarc:join-form`). `checkJoinSpam({ token, website, ip })` returns `ok`, `honeypot` when the hidden `website` field has text, `tooFast` when the form was sent less than 3 seconds after it was shown, `expired` when the token is older than 24 hours, missing or not signed by this install, or `rateLimited` after 5 accepted applications from the same address within an hour, counted by `recordJoinAccepted(ip)` once an application is stored (so a form sent back with errors doesn't count). The counts are kept in memory, swept once 1,000 addresses are held and capped at 10,000. No check asks the visitor anything.
3. `submitJoinApplication(clubId, input)` creates the application (actor `applicant`), sets `license_lookup` from the FCC table (`found` or `not_found`; null without a call sign) whatever the browser sent, submits it and routes it (`routeApplication`), all in one transaction, and returns the application's ID. Invalid input throws `ApplicationError` and stores nothing. With the membership module off it throws `ApplicationError` (`club:closed`).
4. After the transaction commits, `submitJoinApplication` emails the applicant a confirmation (template `applicationReceived`) with the link from `applicationStatusUrl`. When the club has no email set up the application is still stored and the function says no email was sent.

### Radio group and the shared public page (part 2)

5a. `src/ui` has a `RadioGroup` (React Aria `RadioGroup` and `Radio`, documented in `docs/design/system/components/RadioGroup/README.md`): a labelled group of bordered options, each with optional details read with its label, an error under the group with its icon, arrow keys to move and choose, and options at least `control-height` tall. The components page shows one, and its axe and keyboard tests cover it.
5b. The sign-in page's branded signed-out layout is a shared `PublicPage`, so the join page and the status page (#128) can look like the sign-in page.

### Join page (parts 3 to 5)

5. `/join` is open to signed-out visitors and shows the club's branding as the sign-in page does. It lists the club's offered membership types with price, term and eligibility notes as a choice of one (a `RadioGroup`, so they can be compared), then the applicant's details (call sign, name, email, license class, license expiry) and the chosen type's extra questions in form order.
6. Leaving the call sign field fills in name, license class and license expiry from `lookupCallSign` when they are empty, and says so in a polite live region; an unknown call sign says it wasn't found and that the application can still be sent, and the approver sees the note (#128).
7. The form doesn't ask for a date of birth.
8. Sending the form shows the errors next to their fields with a summary at the top; success shows a confirmation that names the email address the link was sent to.
9. With no membership types offered, or the membership module off, the page says the club isn't taking applications online.
10. All text comes from `messages/en-US.json`; the page uses only `src/ui` components, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Join page:** membership types, then details, then extra questions, then Send. Empty: "not taking applications online". Error: summary linking to each field, message next to the input; a rate limit or an expired form says so and keeps what was typed. Success: the form is replaced by a confirmation that names the email address. Loading: the Send button shows it is busy.
- No status page here: #128 builds `/join/status/<id>?key=<key>`, and the confirmation email links to it.

## Settings

None new.

## Out of scope

- The status page, approver emails and approval (#128).
- Paying from the form: a type with a price leaves the application waiting for payment, and the payment issues add checkout.
- Date of birth and youth membership (P1-20).
- Household members on the form: #206 adds them (docs/specs/application-household-members.md), with their own table and their prices in the total.

## Assumptions

- No new tables: the form writes the `application` and `application_event` tables from #126, which are already exported.
- The lookup returns any licence on file, active or not, with its expiry date, so the approver can see an expired licence. The class is stored as its FCC name, which `licenseClassCode` (#128) maps back to a code on approval.
- The browser's lookup result only fills fields; the server looks the call sign up again for `license_lookup`, so the note to the approver can't be faked. The applicant may change the filled fields (the FCC name format may not be how they write it).
- Spam protection is a hidden field, a minimum time to fill the form, a signed form token and a per-address limit kept in memory (like the sign-in rate limit), not a puzzle (P0-07). A filled hidden field gets the same confirmation as a real application, but nothing is stored or sent, so a bot learns nothing. The limits (3 seconds, 24 hours, 5 an hour) are fixed in code, not settings.
- The address used for the rate limit is the first entry of `x-forwarded-for`, as the payment webhooks read it, else `unknown`. Behind no proxy that header can be forged, so the limit slows bots down rather than stopping a determined sender; the hidden field and the time check do most of the work.
- The membership type list shows each type's price for a full term; proration, when the type uses it, is applied when the application is submitted (`price_cents`).
- This ships in five pull requests: the library (criteria 1 to 4); the radio group and shared public page (5a, 5b); the page with its main flow (5, 7, 10); the call sign lookup in the browser and the club's questions step (6); then the error and closed states and their tests (8, 9).
- While only part 3 had landed, the page left out types with a required question; part 4 added the questions step and removed that filter.
- The server action refuses a license class that isn't one of the six FCC names the form offers, so a hand-made request can't store any other text.
- The closed state is tested with the membership module switched off, in the last end-to-end projects with the branding tests, because switching it off affects every other test that opens `/join`. "No types offered" takes the same path in the page and isn't tested separately, since other tests add types to the shared test club.
- A refusal the form can't place on a field it shows (a question added, or a type retired, after the page loaded) asks the applicant to load the page again and says nothing was sent.
- The expired-form, too-fast and rate-limit refusals are covered by unit tests of `checkJoinSpam`; in the browser they share the failure summary that the lost-connection and retired-type tests exercise.
- `src/ui` had no control for a visible choice of one, and a `Select` hides each type's term and eligibility until it is chosen, so part 2 adds `RadioGroup` to the design system rather than ship the form with a dropdown.
