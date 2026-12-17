# Contributing to MyARC

Thank you for helping. You don't need to be a professional developer: testers, writers, treasurers, club officers and people who check state rules are all needed. This guide explains how the team works together, step by step.

## Ways to help

- **Test and report:** try a feature and [open an issue](https://github.com/hawkaz/MyARC/issues/new/choose) when something is wrong or confusing.
- **Improve the docs:** fix anything unclear in [`docs/`](docs/README.md).
- **Verify your state's rules:** Phase 6 needs volunteers to check nonprofit rules for each state against official sources.
- **Design and test with members:** each phase ends with a usability round with five real members.
- **Write code:** pick an issue labeled `good first issue` or one in the current phase.

## Words you'll see

| Word | What it means |
| --- | --- |
| Repository (repo) | The project's folder on GitHub, with every file and its full history |
| Issue | A numbered to-do, bug or question on GitHub (#12) |
| Branch | Your own copy of the project to make changes in, without touching `main` |
| `main` | The official version. Nobody changes it directly |
| Commit | A saved set of changes with a short message saying what changed |
| Push | Sending your commits from your computer to GitHub |
| Pull request (PR) | A request to merge your branch into `main`, where others review it |
| Review | Another person reads the PR and approves it or asks for changes |
| Merge | Bringing an approved PR into `main` |
| Clone | Downloading the repository to your computer to work on it |

## How a change gets made

1. **Start from an issue.** Find one, or open one describing what you want to change. Comment "I'll take this" so two people don't do the same work.
2. **Get the latest `main`.** In GitHub Desktop, choose `main` and click **Fetch origin**, then **Pull origin**.
3. **Make a branch** named for the work, such as `fix/renewal-date` or `feature/member-import`. In GitHub Desktop: **Branch → New branch**.
4. **Make small changes and commit often.** Each commit message says what changed in plain words: "Show the renewal date on the member card".
5. **Push your branch** (**Publish branch** in GitHub Desktop).
6. **Open a pull request.** Fill in the template, and write `Closes #12` (your issue number) so the issue closes when the PR merges.
7. **Respond to review.** A maintainer will comment, ask for changes or approve. Push more commits to the same branch to answer; the PR updates by itself.
8. **A maintainer merges it.** After the merge, delete your branch and go back to step 2 for the next piece of work.

Keep each pull request to one issue and as small as you can. Small PRs get reviewed sooner and break less.

## Rules every change follows

- **Accessibility is part of done.** WCAG 2.2 AA is the minimum: keyboard use, screen reader labels, contrast and text that can be enlarged. See [docs/design/principles.md](docs/design/principles.md).
- **Use the design system.** Colors, type and spacing come from the [MyARC design system](docs/design/system/README.md), never typed in by hand.
- **Use the glossary's words** from [docs/glossary.md](docs/glossary.md) in code and on screen.
- **No club-specific values in code.** Dues, dates, thresholds and voting rules are settings each club makes in the app.
- **Never commit secrets or real member data.** No passwords, API keys, `.env` files, member lists or screenshots with real names, callsigns, emails or addresses. Use made-up sample data such as callsign N0CALL.
- **Big decisions get written down.** If a change alters an architecture decision, add a new file in [docs/adr/](docs/adr/README.md) and discuss it in the PR.

## Building with Claude Code

Most code in this project is written with Claude Code, guided by [CLAUDE.md](CLAUDE.md) and the files in `.claude/`. Follow the steps in [Building one feature with Claude Code](docs/README.md#building-one-feature-with-claude-code): spec first, plan, tests first, proof that it works, review, then a pull request.

You are responsible for every line you submit, whoever typed it. Read the changes before you open a pull request, and never paste secrets or real member data into a prompt.

## Tools

- **GitHub Desktop** (Windows and macOS) is the easiest way to clone, branch, commit and push without the command line.
- **Claude Code** for building features.
- **Docker Desktop** to run the app locally, once Phase 0 exists.

## License of contributions

MyARC is licensed under the GNU Affero General Public License v3.0. By opening a pull request you agree that your contribution is licensed the same way. Before the first outside code contribution is merged, the maintainers will decide whether contributors also sign a contributor license agreement; see [docs/open-items.md](docs/open-items.md).

## Code of conduct

Be kind, assume good intent, and help newcomers. Everyone taking part follows the project's [code of conduct](CODE_OF_CONDUCT.md).

## Questions

Open an issue with the `question` label. There are no silly questions here.
