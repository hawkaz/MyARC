# 0004. Background work

Status: Accepted (December 17, 2026)

## Decision

A job queue stored in PostgreSQL, run by a worker built from the same image.

## Reasons

No extra service such as Redis to install; it runs on a Raspberry Pi.

## Trade-offs

Very large clubs may later need a dedicated queue; the interface allows a swap.

## Library

pg-boss, chosen in [0015](0015-job-queue.md).

## Sources

See [docs/sources.md](../sources.md).
