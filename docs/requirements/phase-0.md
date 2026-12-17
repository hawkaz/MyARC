# Phase 0: Foundations

_From the MyARC planning documents, December 2026._

Phase 0 delivers an empty but complete platform: install, sign-in, roles, settings, audit log, email sending and backups. Every later module plugs into it. No club-facing features yet.

## Install and settings

| ID | Requirement | Done when |
| --- | --- | --- |
| P0-01 | One Docker Compose file runs the web app, a background worker and PostgreSQL. Images are published for amd64 and arm64. | `docker compose up -d` works on a cloud VM and on a 64-bit Raspberry Pi with no file edits. |
| P0-02 | On first start, an init step generates the database password and a master encryption key into a Docker volume. | No `.env` file is needed. Deleting the containers but keeping the volumes keeps all data. |
| P0-03 | A web installer creates the club and its first administrator: club name, state, entity type, time zone, fiscal year start, logo and colors. | A new install reaches the dashboard through the browser alone. |
| P0-04 | Every other setting lives in the database and is edited in the admin area. API keys and passwords are encrypted with the master key. | A search of the code finds no setting read from environment variables except the database URL and key path. |
| P0-05 | Modules can be switched on and off. Switched-off modules vanish from menus, permissions and notifications. | Turning off Inventory hides it everywhere for every role. |
| P0-06 | Branding: logo, primary and accent colors, club name and call sign. The app warns when a color pair fails WCAG contrast. | A color pair below 4.5:1 for body text shows a warning and a suggested fix. |

## People, sign-in and permissions

| ID | Requirement | Done when |
| --- | --- | --- |
| P0-07 | Sign-in with passkeys or an emailed one-time code. Passwords are optional. Administrators and the treasurer must use a passkey or a second factor. | No sign-in step asks the user to solve a puzzle or recall a code from memory. |
| P0-08 | Permissions are granted to positions, committees or people through roles. Positions carry their permissions to whoever holds them. | Moving the Treasurer position to a new person moves all treasurer access in one step. |
| P0-09 | A person can hold several positions. Term dates are kept, so past officers are on record. | The officer history page lists every holder of each position with dates. |
| P0-10 | Every record carries a club ID, and every query is scoped by it. | An automated test proves one club cannot read another club’s rows. |

## Audit, jobs, email and data safety

| ID | Requirement | Done when |
| --- | --- | --- |
| P0-11 | An append-only audit log records who did what and when, with before and after values. Each entry includes a hash of the previous entry. | A verify command reports any altered or deleted entry. |
| P0-12 | A job queue in PostgreSQL runs email, PDF generation, imports, syncs and scheduled tasks, with retries and a status page. | A failed job shows its error and can be retried from the admin area. |
| P0-13 | System email goes through a configured transport: any SMTP relay or Brevo. A test button sends a sample. | Password-free sign-in codes arrive using only settings entered in the browser. |
| P0-14 | Scheduled backups write a compressed database dump and uploaded files to a volume. Optional upload to S3-compatible storage. Restore is a documented one-command step. | A restored backup on a fresh install shows the same data. |
| P0-15 | Upgrades pull a new image, and migrations run automatically. The admin area shows the version and release notes. | Upgrading across two releases keeps all data. |
| P0-16 | Full export of a club’s data as CSV and JSON. | An export opens in a spreadsheet with readable column names. |

## Interface and quality baseline

| ID | Requirement | Done when |
| --- | --- | --- |
| P0-17 | A design system: color tokens, type scale, spacing and accessible components built on React Aria. | Every screen uses only these components and tokens. |
| P0-18 | WCAG 2.2 AA, keyboard-only use and screen reader support. | Automated accessibility checks pass in CI, and a manual screen reader pass of every Phase 0 screen finds no blockers. |
| P0-19 | Interface text lives in message files, ready for translation, with US English first. | No user-facing string is hard-coded in a component. |
| P0-20 | CI runs type-check, lint, unit tests, end-to-end tests and accessibility checks on every pull request. | `main` is protected and cannot merge with a failing check. |

**Exit criteria:** a volunteer with no developer background installs the app on a VM or Raspberry Pi, signs in with a passkey, sets branding and sends a test email, all from the browser.
