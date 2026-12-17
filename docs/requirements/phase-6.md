# Phase 6: Compliance, forms and the state rules pack

_From the MyARC planning documents, December 2026._

Phase 6 builds a compliance calendar from the club’s entity type, tax status and state, and prepares the IRS, ARRL and FCC paperwork clubs file. Many IRS returns must now be filed electronically, so for those the app prepares the data and the filing steps rather than a paper form.

## Compliance calendar

| ID | Requirement | Done when |
| --- | --- | --- |
| P6-01 | The app builds a dated list of obligations from entity type, tax status, fiscal year and state, with owner, reminder dates and a link to each rule’s source. | Changing the fiscal year moves every IRS due date. |
| P6-02 | Each obligation is marked done with the date, who did it and an uploaded confirmation. | The board sees overdue items on the dashboard. |
| P6-03 | Reminders by email to the owning position at set intervals. | Reminders follow the position, not the person. |

## Federal and ham radio filings

| Filing | Rule the app applies | What the app prepares |
| --- | --- | --- |
| IRS Form 990-N | For organizations whose gross receipts are normally $50,000 or less. Filed online only, by the 15th day of the 5th month after the fiscal year ends. | Gross receipts check, the fields the IRS asks for, and the due date |
| IRS Form 990-EZ or 990 | Must be filed electronically through an authorized provider. | A line-by-line data workbook from the ledger’s 990 mapping |
| Loss of exemption | Exempt status is revoked automatically after 3 consecutive years without a required return. | A red warning when a year is missed |
| IRS Form 990-T | Required when gross unrelated business income is $1,000 or more. | A flag on income accounts marked unrelated |
| IRS Form 8822-B | Due within 60 days of a change in responsible party. | A prompt when the President or Treasurer position changes hands, as the club configures |
| IRS Form 1023-EZ | For small organizations meeting the IRS eligibility limits; filed on Pay.gov with a fee. | An eligibility checklist and the data to enter |
| Form 1099-NEC | Payees at or above the year’s reporting threshold; 10 or more information returns must be e-filed. | A payee report and the threshold by tax year |
| Donor acknowledgments | Written acknowledgment for gifts of $250 or more; disclosure for quid pro quo payments over $75. | Letters from Phase 2 records |
| ARRL affiliation | At least 51% of voting members must be ARRL members; the club updates its affiliation every year. | The ARRL share from member records and the annual update data |
| ARRL Club Commission | The club earns a set amount for each eligible new ARRL membership it brings in; some membership types don’t qualify. | A list of new ARRL members recruited by the club |
| FCC club license | A club station license needs at least 4 members and one trustee; changes go through a Club Station Call Sign Administrator. | Trustee and officer data for the change form, and the license expiry from FCC data |

## Forms

| ID | Requirement | Done when |
| --- | --- | --- |
| P6-04 | Form templates are versioned data files, not code, so a changed form needs only a data update. | A new form version is added without a code release. |
| P6-05 | Where a form can be filed on paper, the app fills the official PDF from club records. | The filled PDF matches the official layout. |
| P6-06 | Where filing must be electronic, the app produces a checklist and the values to enter, in the order the filing site asks for them. | The treasurer completes a 990-N using only the app’s checklist. |

## State rules pack

| ID | Requirement | Done when |
| --- | --- | --- |
| P6-07 | Data for all 50 states and DC: annual or biennial report rules and fees, charitable solicitation registration and exemptions, raffle and gaming rules, proxy and electronic voting rules for nonprofit corporations, and filing offices with links. | Every value carries a source URL and a last-verified date. |
| P6-08 | Each state shows a status: verified, partly verified or unverified. Unverified data is shown with a clear notice. | A club in an unverified state sees the notice on every item drawn from that state. |
| P6-09 | The first release ships one state fully verified, chosen by the first club to deploy; the rest are marked unverified. | That state passes a review against its primary sources. |
| P6-10 | The pack lives in the repository as data. Volunteers correct it through pull requests with a source for each change. | A pull request without a source fails CI. |
| P6-11 | Administrators install pack updates from the admin area without upgrading the app. | The admin area shows the pack version and what changed. |
| P6-12 | Values come from primary sources such as state statutes and filing offices. Commercial charts are not copied. | Each source URL points to a government site or an official publication. |

**Exit criteria:** the compliance calendar for a club in the verified state lists every federal, ARRL, FCC and state obligation with correct dates, and the treasurer files the year’s IRS return using the app’s output.
