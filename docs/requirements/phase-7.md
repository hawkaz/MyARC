# Phase 7: Public release and more integrations

_From the MyARC planning documents, December 2026._

Phase 7 makes the project ready for other clubs to install and contribute to.


| ID | Requirement | Done when |
| --- | --- | --- |
| P7-01 | A documentation site: install guides for a VM, a Raspberry Pi and common hosting panels, an administrator guide, and a short guide per role. | A new club installs and configures from the docs without asking for help. |
| P7-02 | Contributor files: README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY with a private reporting address, issue and pull request templates. | GitHub’s community profile shows every item complete. |
| P7-03 | A decision on a contributor license agreement, recorded as an architecture decision before outside code is merged. | The decision is in `docs/adr/`. |
| P7-04 | Signed, versioned releases with release notes and an upgrade path from every earlier release. | An upgrade test runs from the first public release to the latest in CI. |
| P7-05 | A public REST API with scoped tokens and outgoing webhooks for member, payment and event changes. | API documentation is generated from the code. |
| P7-06 | A provider interface so new payment processors and email transports are added as packages without changing core code. | A sample provider passes the shared provider test suite. |
| P7-07 | Import tools for the membership systems clubs commonly leave, starting with spreadsheet templates. | A club moves its data in under an hour. |
| P7-08 | A demo mode with sample data that resets nightly. | Anyone can try every role without installing. |


**Exit criteria:** at least two clubs other than the first run the app, and at least one outside contributor’s change is merged.
