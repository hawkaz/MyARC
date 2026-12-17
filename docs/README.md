# MyARC documentation

This folder holds the planning documents, one Markdown file per topic. Claude Code reads them before building anything. The documents are written for any amateur radio club; club-specific choices such as dues, thresholds and voting rules are settings, never code.

| Section | Repository file |
| --- | --- |
| Vision and principles | `docs/vision.md` |
| Glossary | `docs/glossary.md` |
| Phase plan | `docs/phases.md` |
| Requirements, Phases 0–8 | `docs/requirements/phase-0.md` to `phase-8.md` |
| Architecture decisions | `docs/adr/0001-<slug>.md`, one file per decision |
| Design principles and UI process | `docs/design/principles.md` |
| Open items | `docs/open-items.md` |
| Sources | `docs/sources.md` |
| Feature specs, written during the build | `docs/specs/<feature>.md` ([template](specs/_template.md)) |
| How maintainers review, merge and add people | `docs/maintainers.md` |

## Building one feature with Claude Code

1. Pick the next feature from the current phase’s requirements.
2. Ask Claude to interview you about it until it can write `docs/specs/<feature>.md` with testable acceptance criteria.
3. Start a fresh session in plan mode. Claude reads the spec, the related decisions and the design principles, then proposes a plan for you to approve.
4. Claude writes the tests first, then the code.
5. Claude proves it works: tests, type-check, lint and accessibility checks pass, and it opens the app in Chrome to compare each screen with its mockup. Ask for command output and screenshots, not a summary.
6. A read-only reviewer compares the change with the spec and reports only correctness gaps; then run `/code-review`.
7. Claude opens a pull request, and a maintainer approves the merge.
8. Run `/clear` before the next feature.

## Repository setup for Claude Code

- `CLAUDE.md` under 200 lines: commands, conventions and pitfalls only. Claude reads the file layout itself, so leave it out.
- `.claude/rules/ui.md`, loaded only for interface files: the design principles in short form.
- `.claude/agents/reviewer.md` and `.claude/agents/ux-reviewer.md`, both limited to Read, Grep and Glob: one checks code against the spec, one checks screenshots against the design principles.
- `.claude/settings.json`: a Stop hook that runs type-check and tests before Claude may finish, plus deny rules for `.env` and secret files.
- Skills: `/new-module` (how a module plugs into settings, permissions, the audit log and module switches) and `/release` (started by a person only).
- The `frontend-design` plugin, constrained by the design principles in every UI prompt.
- Branch protection on `main`.

[CLAUDE.md](../CLAUDE.md) is at the repository root, with the commands that work in bash and PowerShell. Scheduled runs follow [.claude/worker.md](../.claude/worker.md).
