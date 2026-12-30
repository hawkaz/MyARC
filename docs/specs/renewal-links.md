# One-click renewal links

Requirements: P1-12
Issue: #140

## The job

A member renews from the reminder email straight to the club's processor checkout, without signing in, in under a minute on a phone, and the link can do nothing else.

## Who uses it

Members (they open the link from their reminder); the renewal job (#139), which puts a new link in each reminder; the payment webhooks (#130), which record the renewal payment and use the link up.

## Design

- **A link is a bearer token for one term's renewal checkout.** The token is 32 random bytes from `node:crypto` (`randomBytes`), base64url (43 characters). Only its SHA-256 hash, base64url without padding, is stored: the way Better Auth stores the emailed sign-in codes (`storeOTP: "hashed"`, docs/specs/sign-in-code.md). A token is found by its hash, so nothing compares a stored secret; a database read gives no usable link.
- **The address** is `{club.address}/renew/{token}`. It names no term, person or club; the install's club is `installedClubId()`, as for the sign-in page.
- **`renewal_link`** has `club_id`, the club policy, `membership_term_id` (same club), `token_hash` (unique), `expires_on` (a date), `used_at` (null until used) and `created_at`.
- **Expiry:** `expires_on` is the term's expiry date plus `renewals.graceDays` as set when the link is made. A link works while the club's date (`clubDate`) is on or before it.
- **Used:** a link is used up when the term it names is renewed. `renewTerm` sets `used_at` on every unused link of the term in the transaction that creates the next term. Opening the page, or starting a checkout that is cancelled, does not use it up, so email scanners that open links (such as Microsoft Defender Safe Links) and a member who backs out don't break it.
- **A working link** has a matching hash in the club, `used_at` null, `expires_on` not past, and its term `active` or `grace`, not renewed. Anything else is refused the same way: the page says the link can't be used and how to renew another way, and says nothing about the member, so a guessed or tampered token learns nothing.
- **What a link can do:** show that one term's person's name, type, expiry date and the amount due, and start a checkout for that amount with purpose `renewal` and purpose ID the term's ID. It starts no session, sets no cookie, and the page has no link into the signed-in app beyond the club's public header.
- **The amount due** is the price of the next term as `renewTerm` would create it (`quoteTerm`, split out of `createMembershipTerm` so both use one calculation), less what has already been paid for the term's renewal (gross less refunds).
- **Audit:** each checkout started through a link is audited as `renewalLink.checkout`, actor the term's person ID, target the term, `after` the processor and amount (no token, hash or address). The payment and the new term are audited by the webhook as before. A refused link is not audited: a token that matches nothing has no target.
- **Processor return:** success and cancel addresses are the renewal page with `checkout=done` or `checkout=cancelled`, so the token goes to the club's own processor, as the application status key does.

## Acceptance criteria

### Links (part 1)

1. A `renewal_link` table has `club_id`, the club policy, `membership_term_id` (same club), `token_hash` (unique), `expires_on`, `used_at` and `created_at`. It is in the full data export with plain-word headers, without `token_hash`.
2. `createRenewalLink(tx, termId, today)` stores a new link for an `active` or `grace` term and returns the token; the table holds only the token's SHA-256 hash, never the token. Two links never share a token.
3. `findRenewalLink(tx, token, today)` returns the term for a working link, and null for a token that matches nothing (including one changed by a character), a link past its `expires_on`, a used link, a link to a renewed term or one not active or grace, and another club's link.
4. When `renewTerm` renews a term, every unused link of that term gets `used_at`, in the same transaction; a payment that renews nothing leaves the links working.

### Checkout through a link (part 2)

5. `startRenewalCheckout(clubId, token, providerName, { description })` checks the link with `findRenewalLink`, then calls the processor's `createCheckout` with the amount due, currency `USD`, the description, payer the term's person, purpose `renewal`, purpose ID the term's ID, and success and cancel addresses on the renewal page with `checkout=done` and `checkout=cancelled`; it returns the processor's address.
6. It refuses (`CheckoutError`), calling no processor, for a link that doesn't work (`notFound`), an unknown or unconnected processor (`provider`) and nothing due (`notDue`).
7. Each checkout it starts is audited as `renewalLink.checkout` by the term's person on the term, with the processor and amount and nothing secret.
8. A verified webhook payment from that checkout renews the term (renewals criterion 5) and uses the link up: opening it again is refused.

### The renewal page and the link in reminders (parts 3 and 4)

9. Each renewal reminder email carries the term's own new link (`{renewUrl}` in `renewalReminder`), made in the transaction that claims the reminder and removed with the claim when the email can't be queued. The lapse notice carries none, since the link expires with the grace period.
10. `/renew/{token}` with a working link shows "Renew your membership", the member's name, the type, the expiry date and the amount, one "Pay with <processor>" button per connected processor (primary with one), and the club's instructions for paying by hand under "Other ways to pay"; with neither, it says to contact the club. Its referrer policy is `no-referrer` and it asks not to be indexed.
11. A link that doesn't work answers with a page that says the link can't be used (expired, already used or not valid, without saying which) and to sign in or contact the club; it names no member.
12. Back from checkout (`checkout=done`) the page says the renewal is paid once the webhook has renewed it, and meanwhile that the club is waiting for the processor, with no pay buttons, reading itself again every 5 seconds for 3 minutes as the application status page does. `checkout=cancelled` says nothing was charged. A failed start says the payment couldn't be started.
13. A member goes from the email's link to the processor's checkout with one press on the page and no sign-in: the page loads on a phone with the pay buttons under the amount (end-to-end test), and pressing one sends the member to that processor's checkout for the link's renewal (unit test of the action, since the processors' keys in the end-to-end database are shared with the payment settings tests).
14. All interface text comes from `messages/en-US.json`; the page uses only `src/ui` components, works by keyboard alone and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Renewal page, working link:** heading, the term (name, type, expiry, amount), pay buttons, other ways to pay. Loading: the pressed button shows it is busy. Error: an alert after a failed start. Success: the paid alert after returning.
- **Renewal page, refused link:** heading "This renewal link can't be used", why it may be (expired, already used, copied wrongly), and what to do: sign in, or contact the club.
- **Renewal page, paid:** after the term is renewed, the same refused page would be confusing straight after paying, so with `checkout=done` and a used link whose term was renewed in the last hour the page says the renewal is paid.

## Settings

None new. The link's life comes from `renewals.graceDays`; the processors and the instructions for paying by hand from the payment settings.

## Out of scope

- A link in the lapse notice, or renewing a lapsed term through a link.
- Renewing a household as one payment; each term has its own link.
- Rate limiting the page: a 256-bit token can't be guessed.
- Signing the member in from the link.
- Stopping a second payment: a member who opens two checkouts (a double tap, or two processors) and pays both has the second payment recorded against a renewed term, which renews nothing; the treasurer refunds it, as for any payment that renews nothing (docs/specs/renewals.md).
- A price that changes between checkout and payment: a checkout paid after the daily job lapsed the term renews from the club's date, and if that term costs more than was paid, nothing renews and the treasurer sees the payment.

## Assumptions

- Four pull requests of about 400 lines: the table and links; the checkout function; the renewal page's data, pay action and text; the page itself with the link in reminders, so no reminder carries a link before its page exists. Only the last closes the issue.
- "Signed" in the issue is met by a random token stored hashed, as the sign-in codes are, rather than an HMAC: a stored token can be used up, which a signature alone can't.
- One link per reminder email: the token can't be read back from its hash, so each reminder makes a new one; all of a term's links are used up together.
- A link is used up by the renewal, not by opening it, so link scanners and cancelled checkouts don't spend it.
- The link expires at the end of the grace period as set when it was made; a later change to the grace period doesn't move it.
- The actor of `renewalLink.checkout` is the term's person ID, as later features store a person's ID.
- The token reaches the club's own processor in the return addresses; the processor already holds the payment details.
- The checkout is audited after the processor answers, so a checkout that couldn't be started isn't recorded as one.
- The renewal page reuses the application status page's pay buttons and refresh, so both pay pages behave alike.
- The paid page after return shows for a link used within the last hour, so a member who pays sees it, and an old link still says it can't be used.

## Open questions

None.
