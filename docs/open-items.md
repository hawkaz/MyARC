# Open items and verification list

_From the MyARC planning documents, December 2026._

The first three items were settled on December 17, 2026, before Phase 0 code. Each becomes an issue in the repository, and a decided item becomes an architecture decision.

| Item | Why it matters | Needed by | Status |
| --- | --- | --- | --- |
| Final license: AGPL-3.0 is recommended | Must be set before the repository is public | Phase 0 | Decided: [0012](adr/0012-license.md) |
| Library choices: ORM (Prisma or Drizzle), PostgreSQL job queue (such as pg-boss), sign-in library, PDF generator | Every module depends on them | Phase 0 | Decided: [0014](adr/0014-orm.md), [0015](adr/0015-job-queue.md), [0016](adr/0016-sign-in.md), [0017](adr/0017-pdf.md), [0018](adr/0018-tooling.md) |
| Contributor license agreement: yes or no | Decides whether the license can change later; must be settled before outside code is merged | Phase 0 | Decided: [0019](adr/0019-contributions.md), none for now |
| Ham Club Online export format and fields, including household and proxy data | Shapes the import wizard for clubs moving from it | Phase 1 | Open: [#37](https://github.com/hawkaz/MyARC/issues/37) |
| Current PayPal fee for US charities | Sources conflict; the app shows fee guidance to clubs | Phase 1 | Open: [#38](https://github.com/hawkaz/MyARC/issues/38) |
| Whether Quicken accepts QIF files into bank accounts | Sources conflict; decides whether QIF export is offered | Phase 2 | Open: [#39](https://github.com/hawkaz/MyARC/issues/39) |
| Gmail notification method for the gateway: Pub/Sub push or polling | Push adds Google Cloud setup steps; polling adds delay | Phase 3 | Open: [#40](https://github.com/hawkaz/MyARC/issues/40) |
| Minimum Google admin roles for each feature, so clubs avoid using a super admin account | Least privilege and a simpler setup guide | Phase 3 | Open: [#41](https://github.com/hawkaz/MyARC/issues/41) |
| Mailman 3 as an optional transport | It has a REST API and runs in a container, but still needs an SMTP relay | Phase 3 | Open: [#42](https://github.com/hawkaz/MyARC/issues/42) |
| Email provider sizing by club size | Free tiers such as Brevo’s 300 emails a day are too small for large clubs | Phase 3 | Open: [#43](https://github.com/hawkaz/MyARC/issues/43) |
| Legal review of bylaws wizard clauses and the not-legal-advice notice | Reduces the risk of a club adopting a flawed clause | Phase 4 | Open: [#44](https://github.com/hawkaz/MyARC/issues/44) |
| National status of ARES Connect | Decides whether volunteer hours export to it or only to reports | Phase 5 | Open: [#45](https://github.com/hawkaz/MyARC/issues/45) |
| State verification: Arizona first, since its rules were researched for this plan; then volunteers for the other 49 states and DC | Unverified data limits what clubs can rely on | Phase 6 | Open: [#46](https://github.com/hawkaz/MyARC/issues/46) |
| Text message notifications | Deferred; revisit with costs and opt-in rules | After Phase 5 | Open: [#47](https://github.com/hawkaz/MyARC/issues/47) |
| Move to Drizzle ORM 1.0 once it is stable | 0.45.x is pinned ([0014](adr/0014-orm.md)); 1.0 has breaking changes | When 1.0 is stable | Open: [#48](https://github.com/hawkaz/MyARC/issues/48) |
| Revisit CLA or DCO before Phase 7 | Outside contributions are expected from Phase 7 ([0019](adr/0019-contributions.md)) | Before Phase 7 | Open: [#49](https://github.com/hawkaz/MyARC/issues/49) |

When an item is settled, record the decision as an architecture decision in `docs/adr/`, link it in the item’s row, and set the status to Decided.
