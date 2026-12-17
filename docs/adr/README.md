# Architecture decisions

_From the MyARC planning documents, December 2026._

The platform is one TypeScript codebase that runs as a web container and a worker container on PostgreSQL, with every club rule in the database and every outside service behind a provider interface. Each row below becomes one file in `docs/adr/` with context, decision, alternatives and consequences.

Each decision starts as **Proposed**, copied from the planning documents. When the maintainers confirm one, change its status to **Accepted** in its file and in this table. To change a decision later, add a new file that supersedes it rather than editing history.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-stack.md) | Stack | Proposed |
| [0002](0002-tenancy.md) | Tenancy | Proposed |
| [0003](0003-configuration.md) | Configuration | Proposed |
| [0004](0004-background-work.md) | Background work | Proposed |
| [0005](0005-email.md) | Email | Proposed |
| [0006](0006-google-groups-moderation-gateway.md) | Google Groups moderation gateway | Proposed |
| [0007](0007-payments.md) | Payments | Proposed |
| [0008](0008-ledger.md) | Ledger | Proposed |
| [0009](0009-google-authorization.md) | Google authorization | Proposed |
| [0010](0010-state-rules-pack.md) | State rules pack | Proposed |
| [0011](0011-voting.md) | Voting | Proposed |
| [0012](0012-license.md) | License | Proposed |
| [0013](0013-accessibility.md) | Accessibility | Proposed |
