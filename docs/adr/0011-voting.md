# 0011. Voting

Status: Proposed (from the planning documents, December 2026)

## Decision

Participation and ballots are stored apart; voters get receipts; ballots are kept for recount; all events go to a hash-chained log. End-to-end verifiable voting in the style of Helios is considered later.

## Reasons

Meets the electronic voting requirements found in state nonprofit law, for example Arizona’s.

## Trade-offs

Not end-to-end verifiable in the first release. ElectionGuard was set aside because Microsoft says it is not designed for internet voting.

## Sources

See [docs/sources.md](../sources.md).
