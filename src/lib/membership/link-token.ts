// Emailed links that act without a sign-in (renewal links, docs/specs/renewal-links.md; parental
// consent, docs/specs/youth-consent.md): a random token in the address, stored only as its hash.
import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes in base64url: 43 characters. */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A new token for an emailed link. */
export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The stored form of a token: SHA-256, base64url without padding. */
export function hashLinkToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}
