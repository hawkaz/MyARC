# Vision and principles

_From the MyARC planning documents, December 2026._

This is a free, open-source web app that runs an amateur radio club from one place: members, dues, money, email lists, meetings, elections, events, equipment and filings. Clubs deploy it themselves with Docker. The design keeps a hosted service possible later without rewriting anything.

## Who it serves

| Audience | What they need most |
| --- | --- |
| Members | Join or renew, pay, RSVP, vote, update their own details |
| Membership manager | Approve applications, track renewals, keep the roster accurate |
| Treasurer | Record every dollar, reconcile with the bank, produce monthly and annual reports |
| Secretary | Minutes, notices, ballots, records retention |
| President and board | A dashboard, approvals, committee oversight |
| Committee chairs | Their own list, folder, events and budget line |
| Webmaster | A public calendar and roster feed for the club’s website |
| Club administrator | Install, settings, integrations, backups |

## Scope

- Clubs of any size, from the 4 people the FCC requires for a club license to several thousand members.
- All 50 US states and DC. State rules are data that clubs can review and correct.
- Any club entity type: unincorporated association, nonprofit corporation, or a club with or without 501(c)(3) or 501(c)(7) status.

## Not in scope

- Live bank connections. Bank data comes in and goes out only through file import and export.
- Clubs outside the United States, for now.
- Text messaging, for now. Notifications are email only.
- Holding money. Payments go straight to the club’s own Square, Stripe or PayPal account.

## Principles

1. **Every club rule is a setting.** Dues, membership types, approval steps, spending thresholds, quorum, proxy rules, the fiscal year and retention periods are set in the web interface. The defaults suit a typical club.
2. **Configure in the browser, not in files.** Only the database connection and a master encryption key live outside the app, and Docker generates both on first run.
3. **Small clubs see a small app.** Modules a club doesn’t use are switched off and disappear from menus.
4. **Accessible to everyone.** WCAG 2.2 AA at minimum, fully usable by keyboard and screen reader, and comfortable for older members.
5. **Money and votes are auditable.** Ledger entries are reversed, never edited. Every vote and every administrative change goes into a tamper-evident log.
6. **Members own their data.** Members can export their own records; clubs can export everything in open formats.
7. **Integrate rather than rebuild.** Use Google Workspace, payment processors and existing exam tools for what they do well; the app manages the club’s side of them.
8. **Free to run and free to keep.** It runs on low-cost hardware, including a Raspberry Pi, and the license keeps improvements open.
