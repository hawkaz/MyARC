# 0005. Email

Status: Proposed (from the planning documents, December 2026)

## Decision

The app manages lists, rules, moderation and archives. Delivery goes through a pluggable transport: SMTP relay, Brevo, Google Groups or groups.io. The app does not run its own outbound mail server.

## Reasons

Major cloud providers block outbound port 25, and inbox providers require SPF, DKIM and DMARC from bulk senders.

## Trade-offs

Clubs need an email provider account; a free tier may limit daily volume.

## Sources

See [docs/sources.md](../sources.md).
