# Foundation

Requirements: P0-17 (tokens and fonts only), P0-18 (automated checks), P0-20 (CI)
Issue: #1

## The job

Give every later Phase 0 task a working, checked starting point: an empty Next.js app on the decided tools, with CI on every pull request. No features.

## Who uses it

Contributors and scheduled Claude Code runs. Nobody outside the project sees it yet.

## Acceptance criteria

1. `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm e2e` pass in a cloud session and in CI.
2. The home page has one h1 (the MyARC lockup, alt text "MyARC") inside `main`.
3. The page's colors come from `src/ui/tokens.css`, generated from `docs/design/system/tokens.json`; the page background is `surface` in light and dark themes.
4. Atkinson Hyperlegible Next loads from `docs/design/system/fonts/`; every font and stylesheet request goes to the app's own origin.
5. A unit test fails when `src/ui/tokens.css` is out of date with `tokens.json`, when a custom property used by `components/bundle.css` is undefined, or when a token reference such as `{ink}` is left unresolved.
6. axe finds no WCAG 2.2 AA violations on the home page at phone and desktop widths in both themes, and the page doesn't scroll sideways at 320px.
7. CI runs install, type-check, lint, unit tests and end-to-end plus accessibility tests against a PostgreSQL 18 service container on every pull request, and uploads screenshots.
8. Dependabot checks npm and GitHub Actions weekly.
9. The Stop hook (tested in `scripts/stop-check.test.ts`) blocks Claude from finishing while type-check or unit tests fail, and lets it stop after 3 blocked attempts.
10. Node.js 26.15.0 is pinned in `.nvmrc` and CI (through `.nvmrc`); `engines` requires 26.15.0 or a later 26.x release. The Dockerfile comes with issue #9.

## Screens and states

The home page only. Its text is temporary and moves into message files with issue #6.

## Settings

None.

## Out of scope

Database code (issue #2), components (issues #7 and #8), the Dockerfile and install Compose file (issue #9).

## Assumptions

- Sizes in tokens.json are given in px; the generator writes spacing and sizes in rem (px ÷ 16) so they follow the browser's text size, as `.claude/rules/ui.md` requires. Radius stays in px.
- `bundle.css` is imported from `docs/design/system/components/` directly, so there is one copy of the component styles.
- The member's theme choice will be a `data-theme` attribute on `html`; without it, the device setting applies.
