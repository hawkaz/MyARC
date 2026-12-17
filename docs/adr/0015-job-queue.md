# 0015. Job queue

Status: Accepted (December 17, 2026)

## Decision

pg-boss 12.x (MIT) is the PostgreSQL job queue from [0004](0004-background-work.md). The worker container runs it from the same image as the web app. Application code reaches it only through a small queue interface in `src/lib/jobs`, so a different queue can replace it later.

## Reasons

- Retries, backoff, cron schedules and dead-letter queues are built in, which covers email, PDFs, imports, syncs, backups and scheduled tasks (P0-12).
- Job state sits in ordinary PostgreSQL tables, so the admin status page can list failed jobs with their errors and retry them.
- Actively maintained: 12.42.2 was published on December 17, 2026. It needs Node.js 22.12 or later.

## Alternatives

- **graphile-worker 0.18** (MIT). Lower pickup latency through LISTEN/NOTIFY, but still a 0.x release, and a status page with retry needs more of our own code.

## Consequences

- pg-boss creates its own schema (`pgboss`). Its tables are infrastructure without a club_id column; every job payload carries the club ID, and handlers scope their work by it.
- Node.js is pinned to the current LTS release; see [0018](0018-tooling.md).

## Sources

- [npm: pg-boss](https://www.npmjs.com/package/pg-boss), version, license and engines checked December 17, 2026
- [npm: graphile-worker](https://www.npmjs.com/package/graphile-worker)
