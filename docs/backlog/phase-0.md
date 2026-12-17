# Phase 0 backlog

An index of the Phase 0 issues, made on December 17, 2026. **The GitHub issues are the source of truth**: labels, comments and any later edits live there, not here.

Each task is one pull request of about 400 changed lines or fewer (lockfile and generated migrations excluded). Scheduled runs pick the lowest-numbered open issue labeled `ready` whose dependencies are merged; see [.claude/worker.md](../../.claude/worker.md).

| Issue | Task | Requirements | Depends on |
| --- | --- | --- | --- |
| [#1](https://github.com/hawkaz/MyARC/issues/1) | Foundation: app scaffold, CI, Dependabot and Stop hook | P0-17 (tokens and fonts only), P0-18 (axe in CI), P0-20 (CI) | none |
| [#2](https://github.com/hawkaz/MyARC/issues/2) | P0-10 Database base and club tenancy | P0-10 | #1 |
| [#3](https://github.com/hawkaz/MyARC/issues/3) | P0-04 Master key and secrets library | P0-04 | #1 |
| [#4](https://github.com/hawkaz/MyARC/issues/4) | P0-04 Settings store in the database | P0-04 | #2, #3 |
| [#5](https://github.com/hawkaz/MyARC/issues/5) | P0-11 Hash-chained audit log and verify command | P0-11 | #2 |
| [#6](https://github.com/hawkaz/MyARC/issues/6) | P0-19 Message files and translation-ready text | P0-19 | #1 |
| [#7](https://github.com/hawkaz/MyARC/issues/7) | P0-17 UI components, part 1: Button, TextField, Checkbox, Alert, StatusBadge | P0-17, P0-18 | #6 |
| [#8](https://github.com/hawkaz/MyARC/issues/8) | P0-17 UI components, part 2: AppShell and DataTable | P0-17, P0-18 | #7 |
| [#9](https://github.com/hawkaz/MyARC/issues/9) | P0-01, P0-02 Docker image and Compose with generated secrets | P0-01, P0-02 | #3 |
| [#10](https://github.com/hawkaz/MyARC/issues/10) | P0-01 Publish amd64 and arm64 images | P0-01 | #9 |
| [#11](https://github.com/hawkaz/MyARC/issues/11) | P0-15 Automatic migrations at start, version and release notes | P0-15 | #2, #9 |
| [#12](https://github.com/hawkaz/MyARC/issues/12) | P0-12 Job queue on pg-boss and the worker process | P0-12 | #2 |
| [#13](https://github.com/hawkaz/MyARC/issues/13) | P0-07 Sign-in core on Better Auth | P0-07 | #2, #3, #4 |
| [#14](https://github.com/hawkaz/MyARC/issues/14) | P0-08 Roles and permissions | P0-08 | #13 |
| [#15](https://github.com/hawkaz/MyARC/issues/15) | P0-08, P0-09 Positions and terms | P0-08, P0-09 | #14 |
| [#16](https://github.com/hawkaz/MyARC/issues/16) | P0-13 Email transports: SMTP and Brevo | P0-13 | #4, #12 |
| [#17](https://github.com/hawkaz/MyARC/issues/17) | P0-03 Installer logic: create the club and first administrator | P0-03 | #4, #5, #13, #14 |
| [#18](https://github.com/hawkaz/MyARC/issues/18) | P0-03 Installer screens: first-run wizard | P0-03 | #8, #17 |
| [#19](https://github.com/hawkaz/MyARC/issues/19) | P0-07 Sign in with an emailed code | P0-07 | #8, #13, #16 |
| [#20](https://github.com/hawkaz/MyARC/issues/20) | P0-07 Passkeys: add one and sign in with it | P0-07 | #19 |
| [#21](https://github.com/hawkaz/MyARC/issues/21) | P0-05 Admin area, dashboard and module switches | P0-05 | #8, #14 |
| [#22](https://github.com/hawkaz/MyARC/issues/22) | P0-08 Positions screen: assign or move a holder | P0-08 | #15, #21 |
| [#23](https://github.com/hawkaz/MyARC/issues/23) | P0-09 Officer history page | P0-09 | #15, #21 |
| [#24](https://github.com/hawkaz/MyARC/issues/24) | P0-07 Require a passkey or second factor for administrators and the treasurer | P0-07 | #20, #15 |
| [#25](https://github.com/hawkaz/MyARC/issues/25) | P0-06 Contrast check and club theme | P0-06 | #7 |
| [#26](https://github.com/hawkaz/MyARC/issues/26) | P0-06 Branding screen | P0-06 | #4, #21, #25 |
| [#27](https://github.com/hawkaz/MyARC/issues/27) | P0-13 Email settings screen with a test button | P0-13 | #16, #21 |
| [#28](https://github.com/hawkaz/MyARC/issues/28) | P0-12 Jobs status page with retry | P0-12 | #12, #21 |
| [#29](https://github.com/hawkaz/MyARC/issues/29) | P0-14 Scheduled backups and one-command restore | P0-14 | #9, #12 |
| [#30](https://github.com/hawkaz/MyARC/issues/30) | P0-14 Optional backup upload to S3-compatible storage | P0-14 | #4, #29 |
| [#31](https://github.com/hawkaz/MyARC/issues/31) | P0-15 About page and upgrade test | P0-15 | #11, #21 |
| [#32](https://github.com/hawkaz/MyARC/issues/32) | P0-16 Full data export as CSV and JSON | P0-16 | #12, #21 |
| [#33](https://github.com/hawkaz/MyARC/issues/33) | P0-01 Install guide for a cloud VM and a Raspberry Pi | P0-01, exit criteria | #10, #18 |
| [#34](https://github.com/hawkaz/MyARC/issues/34) | P0-20 Turn on the main ruleset with required checks | P0-20 | #1 |
| [#35](https://github.com/hawkaz/MyARC/issues/35) | P0-18 Manual screen reader pass of every Phase 0 screen | P0-18 | #18, #19, #20, #26, #27, #28, #23, #22 |
| [#36](https://github.com/hawkaz/MyARC/issues/36) | Phase 0 exit test with a volunteer | Exit criteria | #33, #35, #24 |

Issues #34 to #36 need a person and are labeled `needs-human`. Decision issues #37 to #49 come from [open-items.md](../open-items.md).

Goals, acceptance criteria and likely files are in each issue.
