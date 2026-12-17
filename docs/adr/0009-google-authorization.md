# 0009. Google authorization

Status: Proposed (from the planning documents, December 2026)

## Decision

Each self-hosted club creates an internal OAuth app in its own Google Cloud project. Domain-wide delegation is avoided where an admin role can do the job.

## Reasons

Internal apps need no Google verification and have no user cap for the club’s own domain.

## Trade-offs

Setup has more steps, so the wizard must be very clear. A hosted service would need a verified external app.

## Sources

See [docs/sources.md](../sources.md).
