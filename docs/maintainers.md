# Maintainer guide

How the people who approve and merge changes keep the project healthy. Contributors should read [CONTRIBUTING.md](../CONTRIBUTING.md) instead.

## The one rule

Nothing reaches `main` without a pull request and a review. The `main` branch is protected so that even maintainers go through a pull request; this keeps a record of every change and catches mistakes before they ship.

## Reviewing a pull request

1. Open the pull request and read its description and the issue it closes.
2. Check that the automated checks are green (once Phase 0 adds them).
3. Open **Files changed**. Click a line to leave a comment; explain why, not just what.
4. Look for: does it do what the issue asked, is it small, are there tests, does it follow the design principles and the glossary, and is there any secret or real member data in it.
5. Finish with **Review changes**: **Approve**, **Request changes** or **Comment**.
6. When it's approved and green, click **Squash and merge**, so the change lands on `main` as one commit with a clear message. Then delete the branch.

Be kind and specific. A first-time contributor who gets a friendly review comes back.

## Repository settings to keep

- **Rules → Rulesets:** a ruleset on `main` that requires a pull request with one approval and a code owner review, and blocks force pushes and deletion.
- **General → Pull Requests:** allow squash merging only, and turn on automatically deleting head branches.
- **Security:** private vulnerability reporting and Dependabot alerts on.
- **.github/CODEOWNERS:** lists who must review. Add each new maintainer there.

## Adding people

- In a repository owned by a personal account, everyone you invite as a collaborator can push branches and review; only the owner can change settings. That is fine while the team is small.
- Invite people from **Settings → Collaborators → Add people**, and ask them to read CONTRIBUTING.md first.
- When the project has two or more regular maintainers, consider moving the repository to a free GitHub organization, which allows teams and finer roles. GitHub redirects the old address after a transfer.

## Labels

GitHub creates `bug`, `documentation`, `duplicate`, `enhancement`, `good first issue`, `help wanted`, `invalid`, `question` and `wontfix` with every repository. Add these from **Issues → Labels → New label**:

| Label | Use |
| --- | --- |
| `phase-0` … `phase-8` | Which phase the work belongs to |
| `accessibility` | Anything about WCAG, keyboard or screen readers |
| `design` | Needs a mockup or design decision first |
| `decision` | Needs an architecture decision in docs/adr/ |
| `state-rules` | State rules pack research and verification |
| `security` | Hardening work that is safe to discuss publicly |

## Turning plans into issues

Each row of [open-items.md](open-items.md) becomes an issue with the `decision` label. Each requirement in the current phase becomes an issue with its ID in the title, such as "P0-01 Install wizard", and its phase label. Work only on the current phase.

## Decisions

When an open item is settled, write it in [docs/adr/](adr/README.md), link it from the item's row, and set the status to Decided. The decisions needed before Phase 0 code (license, library choices and contribution terms) were settled on December 17, 2026; see [ADRs 0012 and 0014 to 0019](adr/README.md).
