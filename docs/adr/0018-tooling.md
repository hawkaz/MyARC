# 0018. Tooling and versions

Status: Accepted (December 17, 2026)

## Decision

| Tool | Version | License |
| --- | --- | --- |
| Node.js | 26 LTS ("Lithium", 26.15.0 at decision time), pinned in `.nvmrc`, `package.json` `engines`, the Dockerfile and CI | MIT |
| pnpm | 12.x, pinned through `packageManager` in `package.json` | MIT |
| Next.js | 16.5 | MIT |
| TypeScript | 6.0, strict mode | Apache-2.0 |
| Vitest | 5.1 for unit tests | MIT |
| Playwright | 1.66 for end-to-end tests | Apache-2.0 |
| @axe-core/playwright | 4.14, a development dependency only | MPL-2.0 |
| ESLint | 9.x, flat config | MIT |

Exact versions are pinned and committed in `pnpm-lock.yaml`. Dependabot (`.github/dependabot.yml`) checks npm packages and GitHub Actions weekly, so each upgrade arrives as its own pull request.

## Reasons

- TypeScript 7.0 (the native port) and ESLint 10 are out, but `typescript-eslint` 8.76 and `eslint-config-next` 16.5 support TypeScript below 6.1, and the React, jsx-a11y and import plugins support ESLint up to 9. Move up when they do; Dependabot will offer it.

- Node.js 26 has been the Active LTS release since October 28, 2026 and is supported to April 2029. It meets pg-boss's Node.js 22.12 minimum.
- Vitest and Playwright are the common choices for TypeScript and Next.js, so contributors know them.
- axe runs inside the Playwright tests, so accessibility checks run in CI on every pull request (P0-18, P0-20).
- @axe-core/playwright is MPL-2.0. It is only used in tests and never shipped in the image, so it does not affect the AGPL-3.0 distribution.

## Sources

- [Node.js release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) and [nodejs.org release index](https://nodejs.org/dist/index.json), checked December 17, 2026
- npm registry entries for each package, checked December 17, 2026
