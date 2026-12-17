# Open items and verification list

_From the MyARC planning documents, December 2026._

Fourteen questions remain open; the first three must be settled before Phase 0 code is written. Each becomes an issue in the repository, and a decided item becomes an architecture decision.

| Item | Why it matters | Needed by | Status |
| --- | --- | --- | --- |
| Final license: AGPL-3.0 is recommended | Must be set before the repository is public | Phase 0 | Open |
| Library choices: ORM (Prisma or Drizzle), PostgreSQL job queue (such as pg-boss), sign-in library, PDF generator | Every module depends on them | Phase 0 | Open |
| Contributor license agreement: yes or no | Decides whether the license can change later; must be settled before outside code is merged | Phase 0 | Open |
| Ham Club Online export format and fields, including household and proxy data | Shapes the import wizard for clubs moving from it | Phase 1 | Open |
| Current PayPal fee for US charities | Sources conflict; the app shows fee guidance to clubs | Phase 1 | Open |
| Whether Quicken accepts QIF files into bank accounts | Sources conflict; decides whether QIF export is offered | Phase 2 | Open |
| Gmail notification method for the gateway: Pub/Sub push or polling | Push adds Google Cloud setup steps; polling adds delay | Phase 3 | Open |
| Minimum Google admin roles for each feature, so clubs avoid using a super admin account | Least privilege and a simpler setup guide | Phase 3 | Open |
| Mailman 3 as an optional transport | It has a REST API and runs in a container, but still needs an SMTP relay | Phase 3 | Open |
| Email provider sizing by club size | Free tiers such as Brevo’s 300 emails a day are too small for large clubs | Phase 3 | Open |
| Legal review of bylaws wizard clauses and the not-legal-advice notice | Reduces the risk of a club adopting a flawed clause | Phase 4 | Open |
| National status of ARES Connect | Decides whether volunteer hours export to it or only to reports | Phase 5 | Open |
| State verification: Arizona first, since its rules were researched for this plan; then volunteers for the other 49 states and DC | Unverified data limits what clubs can rely on | Phase 6 | Open |
| Text message notifications | Deferred; revisit with costs and opt-in rules | After Phase 5 | Open |

When an item is settled, record the decision as an architecture decision in `docs/adr/`, link it in the item’s row, and set the status to Decided.
