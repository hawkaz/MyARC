# 0002. Tenancy

Status: Proposed (from the planning documents, December 2026)

## Decision

One database, a club ID on every row, every query scoped by it, and PostgreSQL row-level security as a second guard.

## Reasons

A single club install and a future hosted service run the same code.

## Trade-offs

Every query and test must carry the club ID.

## Sources

See [docs/sources.md](../sources.md).
