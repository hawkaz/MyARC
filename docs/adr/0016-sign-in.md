# 0016. Sign-in

Status: Accepted (December 17, 2026)

## Decision

Better Auth 1.7 (MIT) with its `@better-auth/passkey`, `emailOTP` and `twoFactor` plugins, on the Drizzle adapter. Its organization plugin is **not** used. Clubs, positions, committees, roles and permissions are MyARC's own tables.

## Reasons

- Passkeys and emailed one-time codes, with no password and no puzzle, meet P0-07 and [0013](0013-accessibility.md). The two-factor plugin enforces a second factor for administrators and the treasurer.
- The Better Auth team has maintained Auth.js since 2025 and recommends Better Auth for new projects; Auth.js v5 is still in beta.
- Passkeys are built on SimpleWebAuthn, so the WebAuthn code is not ours to get wrong.

## The secret

Better Auth's `secret` option is passed in code, derived from the master key with HKDF (SHA-256, info `myarc:better-auth`) through `src/lib/secrets`. `BETTER_AUTH_SECRET` and every other auth environment variable are never read, keeping P0-04 and [0003](0003-configuration.md) intact. The emailOTP plugin's `sendVerificationOTP` sends through the club's configured transport (P0-13).

## Why not the organization plugin

The plugin (checked in the 1.7.30 package and its documentation) gives an `organization` table, a `member` table joining a user to an organization with a `role` text field (several roles stored comma-separated), invitations, teams and an optional `organizationRole` table for custom roles. It does not fit Phase 0:

- Roles attach only to a member. P0-08 needs permissions granted to **positions**, **committees** or people, with a position carrying its permissions to whoever holds it.
- There are no term dates or history, which P0-09 needs for officer history.
- Its `member` table would collide with the glossary's Member (a person with a membership term), and its owner/admin/member roles, invitations and self-service organization creation would all have to be switched off.
- Permissions would live in two systems.

## How the glossary maps to Better Auth tables

| Glossary | Table | Notes |
| --- | --- | --- |
| Club | `club` (ours) | Created by the installer (P0-03). |
| Person | `person` (ours) | Has `club_id` and a nullable, unique `user_id`. Most people never sign in (vendors, guests, former members), so a person exists without a user. |
| (sign-in identity) | `user` (Better Auth) | One per person who can sign in. Gets a required `club_id` through `additionalFields`, so row-level security covers it. Its name and email mirror the person's. |
| (sign-in records) | `session`, `account`, `verification`, `passkey`, `twoFactor` (Better Auth) | Each gets `club_id`, set from the user, so every table follows [0002](0002-tenancy.md). |
| Position, Committee, Role, Permission | ours | Built in the roles and positions tasks. |

## Consequences

- Better Auth requires `user.email` to be unique across the database. With `club_id` on `user`, one email address can sign in to only one club per install. That is fine for self-hosted single-club installs; a hosted service (Phase 8) would need a new decision that supersedes this one.
- Better Auth's tables keep its column names (camelCase) through the Drizzle schema, mapped to snake_case columns.

## Sources

- [Auth.js is now part of Better Auth](https://better-auth.com/blog/authjs-joins-better-auth)
- [Better Auth organization plugin docs](https://raw.githubusercontent.com/better-auth/better-auth/main/docs/content/docs/plugins/organization.mdx) and [options](https://raw.githubusercontent.com/better-auth/better-auth/main/docs/content/docs/reference/options.mdx)
- [npm: better-auth](https://www.npmjs.com/package/better-auth) and [@better-auth/passkey](https://www.npmjs.com/package/@better-auth/passkey), checked December 17, 2026
