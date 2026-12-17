# Commands
<!-- Placeholders until Phase 0 creates the app; update them in the same pull request that adds the scripts. -->
- Install: pnpm install
- Dev: docker compose up -d db && pnpm dev
- One test file: pnpm vitest run path/to/file.test.ts
- Type-check: pnpm tsc --noEmit
- Lint: pnpm lint
- End-to-end and accessibility: pnpm e2e

# Workflow
- Never commit to main. Work on a branch named fix/<topic> or feature/<topic> and open a pull request.
- Follow docs/README.md, "Building one feature with Claude Code": spec, plan, tests first, proof, review, pull request.
- Read the spec in docs/specs/, the related decisions in docs/adr/ and the phase requirements in docs/requirements/ before planning.
- Keep each pull request to one issue; write "Closes #<number>" in its description.
- Show command output and screenshots as proof, not a summary.

# Conventions
- Use the terms in docs/glossary.md in code and UI text
- Every table has club_id; every query is scoped by it
- Settings live in the database and the admin UI, never in new env vars
- UI uses only components from src/ui and tokens from the design system in docs/design/system/
- Money is integer cents in a double-entry ledger; reverse a posted entry, never edit it
- WCAG 2.2 AA is the minimum for every screen; accessibility checks are part of done

# Pitfalls
- Secrets are encrypted with the master key; use src/lib/secrets
- State rules and form templates are data in packs/, not code
- Never put real member data in tests, fixtures, screenshots or issues; use sample data such as callsign N0CALL
