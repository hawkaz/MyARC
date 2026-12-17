# Phase 1: Membership, roster and payments

_From the MyARC planning documents, December 2026._

Phase 1 lets a club stop using its current membership system: members join, pay, renew and update their details, and the membership manager approves and tracks them. Every online payment is recorded for the treasurer automatically.

## Membership types and applications

| ID | Requirement | Done when |
| --- | --- | --- |
| P1-01 | The club defines membership types: name, price (zero allowed), term length, renewal model (calendar year, fiscal year or anniversary), proration, voting rights, eligibility notes and whether household members may be added. | A club can offer free membership and paid membership side by side. |
| P1-02 | Household members: the club sets, per membership type, how many are allowed, what each costs and whether each votes. | A household with two voting and one non-voting member shows correct counts on the roster and voter list. |
| P1-03 | A public application form with club-defined extra fields. Entering a call sign fills in name, license class and license expiry from FCC license data. | A valid call sign fills the form; an unknown one is accepted with a note. |
| P1-04 | Approval mode per membership type: manual approval by any position with the approve permission, or automatic once the application and any payment are complete. | Both modes work, and approvers get an email for each waiting application. |
| P1-05 | Applicants see their status, and approvers can approve, reject or ask for more information with a message. | Every decision and message is in the audit log. |

## Payments

| ID | Requirement | Done when |
| --- | --- | --- |
| P1-06 | Online payment through each club’s own Square, Stripe or PayPal account using the provider’s hosted checkout. The app never sees card numbers. | A test payment in each provider’s sandbox marks the application paid. |
| P1-07 | Provider webhooks are verified, and every payment is stored with gross amount, processor fee and net amount. Payouts to the bank are stored too. | A replayed webhook creates no duplicate payment. |
| P1-08 | Zelle, cash and check payments are recorded by hand, with the payer, reference and date. | A manual payment completes an application in the same way as an online one. |
| P1-09 | Refunds and partial refunds are recorded against the original payment. | A refunded payment shows on the member record and in the payment list. |
| P1-10 | Optional email to the treasurer and other chosen positions for each payment, or as a daily summary. | Each recipient can choose per payment or daily. |

## Renewals and records

| ID | Requirement | Done when |
| --- | --- | --- |
| P1-11 | Renewal reminders at club-set intervals before expiry, a grace period, then a lapse notice. | Reminders stop as soon as the member pays. |
| P1-12 | One-click renewal links that open checkout without a sign-in. | A member renews from the email on a phone in under one minute. |
| P1-13 | Members edit their own contact details, household and preferences, and see their payment history. | Changes the club marks as reviewed go to the membership manager first. |
| P1-14 | Each member record keeps ARRL membership status, license details and the date FCC data was last refreshed. | The dashboard shows the share of voting members who are ARRL members. |
| P1-15 | FCC license data refreshes weekly from the FCC’s bulk downloads. Expired or changed licenses are flagged to the membership manager. | A license that changed class updates the member record. |
| P1-16 | Printable and digital membership cards. | A card PDF shows name, call sign, type and expiry in the club’s branding. |

## Roster and privacy

| ID | Requirement | Done when |
| --- | --- | --- |
| P1-17 | Roster visibility is set per club and per field: public, members only or board only. | A signed-out visitor sees only fields marked public. |
| P1-18 | Members can hide their own phone, email or address from other members. | The board still sees hidden fields; members do not. |
| P1-19 | Roster export to CSV and PDF, filtered by type, status and household. | The export respects the viewer’s permissions. |
| P1-20 | Members under 13 need a parent or guardian’s consent, recorded before any personal data is collected online. | The application form asks for date of birth only when the club enables youth membership. |

## Moving in and measuring

| ID | Requirement | Done when |
| --- | --- | --- |
| P1-21 | Import wizard for members, households and payment history from CSV, with column mapping, preview and error report. | A spreadsheet export from the club’s previous system imports with every error listed by row. |
| P1-22 | Dashboard: member count, new, renewed and lapsed this period, membership history by month, and officers. Each tile can be shown to members or board only. | The board chooses what members see. |

**Exit criteria:** the club runs a full renewal season and accepts new members end to end, with all past members imported and every online payment recorded with its fee.
