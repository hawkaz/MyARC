# Architecture decisions

_From the MyARC planning documents, December 2026._

The platform is one TypeScript codebase that runs as a web container and a worker container on PostgreSQL, with every club rule in the database and every outside service behind a provider interface. Each row below becomes one file in `docs/adr/` with context, decision, alternatives and consequences.

Each decision starts as **Proposed**, copied from the planning documents. When the maintainers confirm one, change its status to **Accepted** in its file and in this table. To change a decision later, add a new file that supersedes it rather than editing history.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-stack.md) | Stack | Accepted |
| [0002](0002-tenancy.md) | Tenancy | Proposed |
| [0003](0003-configuration.md) | Configuration | Proposed |
| [0004](0004-background-work.md) | Background work | Accepted |
| [0005](0005-email.md) | Email | Proposed |
| [0006](0006-google-groups-moderation-gateway.md) | Google Groups moderation gateway | Proposed |
| [0007](0007-payments.md) | Payments | Accepted |
| [0008](0008-ledger.md) | Ledger | Proposed |
| [0009](0009-google-authorization.md) | Google authorization | Proposed |
| [0010](0010-state-rules-pack.md) | State rules pack | Proposed |
| [0011](0011-voting.md) | Voting | Proposed |
| [0012](0012-license.md) | License | Accepted |
| [0013](0013-accessibility.md) | Accessibility | Proposed |
| [0014](0014-orm.md) | ORM: Drizzle 0.45.x | Accepted |
| [0015](0015-job-queue.md) | Job queue: pg-boss 12.x | Accepted |
| [0016](0016-sign-in.md) | Sign-in: Better Auth 1.7 | Accepted |
| [0017](0017-pdf.md) | PDF generation: PDFKit, tagged | Accepted |
| [0018](0018-tooling.md) | Tooling and versions | Accepted |
| [0019](0019-contributions.md) | Contribution terms: no CLA or DCO for now | Accepted |
| [0020](0020-interface-text.md) | Interface text: next-intl and eslint-plugin-i18next | Accepted |
| [0021](0021-ui-libraries.md) | Interface libraries: React Aria Components and lucide-react | Accepted |
| [0022](0022-settings-validation.md) | Settings validation: zod | Accepted |
| [0023](0023-email-libraries.md) | Email libraries: nodemailer, and fetch for Brevo | Accepted |
| [0024](0024-s3-client.md) | S3 client: @aws-sdk/client-s3 | Accepted |
| [0025](0025-stripe-library.md) | Stripe client: stripe | Accepted |
| [0026](0026-ham-club-online-import.md) | No Ham Club Online import preset | Accepted |
| [0027](0027-paypal-fee-guidance.md) | No fixed PayPal fee in the app | Accepted |
| [0028](0028-paypal-client.md) | PayPal client: fetch, no PayPal package | Accepted |
| [0029](0029-square-client.md) | Square client: fetch, no Square package | Accepted |
| [0030](0030-pdf-checks-and-fonts.md) | PDF tests with pdf.js; TrueType fonts and a patch for PDFKit | Accepted |
