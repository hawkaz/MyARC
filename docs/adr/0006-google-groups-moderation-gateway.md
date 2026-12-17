# 0006. Google Groups moderation gateway

Status: Proposed (from the planning documents, December 2026)

## Decision

The list address is a Workspace mailbox the app reads. The app holds and moderates messages, then posts approved ones to a delivery-only Google Group that only the app may post to.

## Reasons

Google offers no API to approve held group messages, and its own moderation screen is a poor fit for volunteers.

## Trade-offs

Messages are re-sent by the app, so From is rewritten to the list address with Reply-To set to the sender. Google’s per-group and per-account daily limits apply.

## How it flows

```mermaid
flowchart LR
  S[Member sends to the list address] --> M[Workspace mailbox the app reads]
  M --> A{Moderator decides in the app}
  A -- Approve --> G[Delivery-only Google Group]
  G --> R[Members receive it]
  A -- Reject --> X[Sender gets the reason by email]
```

Moderators work only in the app, and members never see Google’s moderation screen.

## Sources

See [docs/sources.md](../sources.md).
