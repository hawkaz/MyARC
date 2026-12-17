# 0004. Background work

Status: Proposed (from the planning documents, December 2026)

## Decision

A job queue stored in PostgreSQL, run by a worker built from the same image.

## Reasons

No extra service such as Redis to install; it runs on a Raspberry Pi.

## Trade-offs

Very large clubs may later need a dedicated queue; the interface allows a swap.

## Sources

See [docs/sources.md](../sources.md).
