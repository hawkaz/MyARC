# Phase 8: Hosted service

_From the MyARC planning documents, December 2026._

Phase 8 is optional: a hosted service for clubs that don’t want to run a server, built on the multi-club design already in place.


| ID | Requirement | Done when |
| --- | --- | --- |
| P8-01 | Self-service sign-up creates a club on a shared installation, with the same first-run steps as a self-hosted install. | A club starts using the service in minutes. |
| P8-02 | Per-club data isolation enforced in the database as well as in code. | Isolation tests run on every release. |
| P8-03 | Per-club export and transfer to a self-hosted install. | An exported club restores on a self-hosted install with no data loss. |
| P8-04 | A shared Google OAuth app for hosted clubs, verified by Google for the scopes it uses. Self-hosted clubs keep using their own internal app. | Google verification is complete before launch. |
| P8-05 | Per-club backups, monitoring and an uptime status page. | A single club can be restored without affecting others. |
| P8-06 | Terms of service, privacy policy and a data processing statement. | Reviewed by a lawyer before launch. |
