# 0003. Configuration

Status: Proposed (from the planning documents, December 2026)

## Decision

All settings in the database, edited in the browser. Only the database URL and a master key file sit outside it, both generated on first run. Secrets in settings are encrypted with that key.

## Reasons

Volunteers can run it without editing files, as with Nextcloud’s web installer.

## Trade-offs

Losing the key volume makes stored secrets unreadable, so backups must include it.

## Sources

See [docs/sources.md](../sources.md).
