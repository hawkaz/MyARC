# Membership cards

Requirements: P1-16
Issue: #142

## The job

A member shows their membership card on a phone or prints it, and the membership manager prints any member's card, each card showing the member's name, call sign, membership type and expiry in the club's branding.

## Who uses it

- Every signed-in person with a current term: sees and prints their own card.
- The membership manager (`membership.manage`): prints the card of any member with a current term.

## The model

- **Card**: built by `membershipCard(tx, personId)` from what is already stored, never kept itself: the person's name (`person`), call sign (`member_record`), and one current (active or grace) term (`membership_term`) with its membership type's name and its end date (the expiry; none for a term without one). The club's name and call sign (`club.callSign`) head the card.
- **The term on the card**: the current term that expires last (a term without an end date counts as expiring last), then by type name. A person without a current term has no card.
- **Who may get a card**: `mayGetCard(tx, requesterId, personId)` is true when the requester is that person, or has `membership.manage`, and the person has a card. Nobody else gets one.
- **Card PDF**: made by the worker (ADR 0017) as a `membership.card` job with `{ requesterId, personId }`, written in the requester's own folder on the uploads volume, where only their newest card PDF stays, as the roster PDF is.

## Acceptance criteria

1. `membershipCard(tx, personId)` returns `{ personId, name, callSign, typeName, expiresOn, grace, clubName, clubCallSign }` for a person with a current term, choosing the term as the model says; it returns null for a person with no current term (pending, lapsed or cancelled only), an ID that isn't a UUID, or a person of another club.
2. `mayGetCard(tx, requesterId, personId)` is true for the person themselves and for a requester with `membership.manage`, and false for anyone else (a member, a viewer with `membership.view` only, a person of another club), and for anyone when the person has no card or the membership module is off.
3. `cardPdf(tx, personId)` returns `{ filename, pdf }`: `membership-card-<call sign or name>.pdf` (letters, digits and hyphens only), a tagged PDF (ADR 0017) with the document language `en-US`, the title "Membership card · <club name>" shown in the viewer's title bar, the Atkinson Hyperlegible Next font, and, in reading order, a heading with the club's name (and call sign when set) and a paragraph each for the name, call sign ("None" without one), membership type and expiry ("No expiry date" without one; "In grace period" added for a grace term). The card is drawn at wallet size (3.375 by 2.125 inches, taller only when a long value needs more lines, since no value is cut short) with a cut line; its band uses the club's light header color from `deriveClubColors` and the text on it the paired `on-header` color, or, with no secondary color, the derived `brand` and `on-brand`, so it meets the contrast check (#25); the club's logo, when it is a PNG or JPEG and the band is the header color it was checked against, is a figure with the logo's alt text. Decorative drawing is an artifact. Tests read the PDF back and check the tags, title, language, font, text and order.
4. The `membership.card` job makes the card PDF only while `mayGetCard` holds for the requester and the person when it runs, writes it in the requester's folder replacing their older one, and writes one `membership.card` audit entry (actor the requester, target the person). A job it refuses fails and writes no file or audit entry. `currentCardPdf(tx, clubId, requesterId)` returns the requester's newest card job and its file, the file only for 24 hours and while `mayGetCard` still holds; otherwise the folder is emptied.
5. Part 3: `/membership/me/card` (linked from My membership as "My membership card") shows the signed-in person's card as a page: a heading and a definition list of the same values, in the club's colors, readable by screen readers; without a current term it says there is no card and why. It reads only the signed-in person's data. With the membership module off it answers not found.
6. Part 4: "Create card PDF" on the card page and, for a viewer with `membership.manage`, on the member page queues the job for that person (a requester `mayGetCard` refuses queues nothing and gets not found). `/membership/card/pdf` shows the requester's newest card job (none, waiting and refreshing, failed, or ready with "Download PDF", naming whose card), and `/membership/card/pdf/download` sends the file to that requester only.
7. Security: tests show a member gets only their own card (a forged person ID queues nothing, a job for another person fails), the membership manager gets any member's, and someone with `membership.view` only, someone signed in without permissions and someone of another club get none.
8. End-to-end tests: a member opens their card page and downloads their card PDF and reads what it holds; the manager prints a member's card from the member page; another member gets not found. The pages pass the axe WCAG 2.2 AA checks on phone and desktop, light and dark.
9. No new table: cards are built from stored records and the PDF files are kept on the uploads volume like roster PDFs; the audit entries are already in the full data export.
10. All interface text comes from `messages/en-US.json`.

## Screens and states

- **My membership card** (`/membership/me/card`): heading, the card (a band with the club's name and call sign, then the member's name as the card's heading and a definition list of call sign, membership type and expiry), then "Create card PDF". Empty: "You don't have a membership card yet", why (no current membership) and what to do (ask the membership manager). Error: an alert with a retry. No loading file, so not found keeps its status, as on My membership.
- **Card PDF** (`/membership/card/pdf`): the requester's newest card PDF, as the roster PDF page: none yet, waiting (refreshing itself; after two minutes, taking longer than usual), failed, or ready with "Download PDF".

## Settings

None. The card follows the club's name, call sign, colors and logo (branding, #26).

## Out of scope

- Batch printing many cards on one sheet.
- Photos, QR codes or barcodes on the card.
- Wallet passes (Apple Wallet, Google Wallet).
- Cards for people without a current term, such as pending applicants.

## Open questions

None.

## Assumptions

- Built in four pull requests: the card, who may get it and this spec first; then the PDF and its worker job; then the digital card page; then creating and downloading the PDF from the card and member pages.
- The PDF is made in the worker, as ADR 0017 says for generated PDFs, with the roster PDF's pattern (a job, the requester's own folder, the newest file kept for 24 hours).
- A card shows one term: the one that expires last, so a member with two types sees the one that keeps them a member longest.
- A grace term still gets a card, marked "In grace period", since the member is still current (glossary).
- Making a card PDF is audited because the manager can make one for any member; making one's own is audited too, so the log is one rule.
- A WebP logo is left off the PDF (PDFKit draws only PNG and JPEG); the club's name still heads the card.
- The card's band uses the light theme's derived header colors in the PDF, since paper is light; with no secondary color, the derived brand fill and its text color, since the design system's default header (a white band) wouldn't show the club's colors on paper.
- A long name or club name makes the card taller rather than being cut short, so the tagged text always holds the whole value.
- When the requester's newest card job failed or was cancelled, any older card file is removed: the page shows only the newest job.
- The expiry reads in full ("December 31, 2026"), as in renewal emails, so a card shown to someone else can't be misread; the type's label is "Membership type", the glossary's word.
- The logo goes only on a band of the club's header color, the color the branding screen checks it against; on the brand-color band (no secondary color) it is left off.
- The card PDF page names whose card a job is for while it waits, after it fails and when it is ready (the slow and gone states keep their general wording), from the job's payload (`findJob` now returns it), and only while the requester may still get that card; its back link returns to the member page when the manager printed someone else's card, and to one's own card otherwise.
- "Create card PDF" uses the roster's Create PDF button, which can't be pressed twice while its form is sent.
- The download is named `membership-card.pdf`; the page already says whose card it is.
