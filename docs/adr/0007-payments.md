# 0007. Payments

Status: Proposed (from the planning documents, December 2026)

## Decision

Each club connects its own Square, Stripe or PayPal account. Payment uses the provider’s hosted checkout; verified webhooks record gross, fee and net, and payouts. Zelle is recorded by hand because it has no public API for this.

## Reasons

No card data touches the app. Fee and payout data make reconciliation automatic.

## Trade-offs

Each provider needs its own adapter and sandbox tests.

## Sources

See [docs/sources.md](../sources.md).
