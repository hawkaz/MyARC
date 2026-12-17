<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/design/system/assets/logos/myarc-lockup-reversed.svg">
    <img src="docs/design/system/assets/logos/myarc-lockup.svg" alt="MyARC" width="320">
  </picture>
</p>

MyARC is free, open-source software for running an amateur radio club from one place: members and dues, the treasurer's books, email lists, meetings and elections, events, equipment and filings. Each club runs its own copy with Docker and puts its own logo and colors on it.

> **Status: planning.** There is no code yet. The plans, requirements and design are in [`docs/`](docs/README.md), and building starts with [Phase 0](docs/requirements/phase-0.md).

## Why

Most clubs run on volunteers, spreadsheets and paid membership services. MyARC aims to give any club, of any size, one tool that a volunteer can install and an officer can use without training, built for members of every age and ability.

## What's planned

| Phase | Delivers |
| --- | --- |
| 0 | Foundations: install from the browser, sign-in, roles, settings, audit log, email, backups |
| 1 | Membership, roster and payments |
| 2 | Treasurer and accounting |
| 3 | Communications and Google Workspace |
| 4 | Governance, meetings and voting |
| 5 | Events, calendar and operations |
| 6 | Compliance, forms and the state rules pack |
| 7 | Public release and more integrations |
| 8 | Hosted service, only if clubs want one |

Each phase ends with a gate a real club must pass. See the [phase plan](docs/phases.md).

## Get involved

- **Try it, test it, report problems:** open an [issue](https://github.com/hawkaz/MyARC/issues/new/choose).
- **Help build it:** read [CONTRIBUTING.md](CONTRIBUTING.md) first. No experience with shared projects is needed; it explains every step.
- **Found a security problem?** Don't open an issue. Follow [SECURITY.md](SECURITY.md).

## Built with

TypeScript, Next.js and React, PostgreSQL and Docker Compose ([why](docs/adr/0001-stack.md)), with React Aria for accessible components and WCAG 2.2 AA as the minimum ([why](docs/adr/0013-accessibility.md)). The look comes from the [MyARC design system](docs/design/system/README.md).

## License

MyARC is licensed under the GNU Affero General Public License v3.0. See [LICENSE](LICENSE).
