// One-click renewal links (P1-12, docs/specs/renewal-links.md). A link is a random token for one
// term's renewal checkout; only its SHA-256 hash is stored, as the emailed sign-in codes are
// (Better Auth's storeOTP: "hashed"). Relative imports only: the worker makes links in reminders.
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub, MembershipError } from "./households.ts";
import { renewed } from "./renewals.ts";

/** 32 random bytes in base64url: 43 characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The stored form of a token: SHA-256, base64url without padding. */
export function hashRenewalToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

/** The term a working link opens checkout for. */
export type RenewalLinkTerm = { linkId: string; termId: string; personId: string; membershipTypeId: string; endDate: string; status: "active" | "grace" };

/**
 * Stores a new link for an active or in-grace term that expires, working until the term's expiry
 * date plus the grace period, and returns its token. today is the club's date (YYYY-MM-DD).
 */
export async function createRenewalLink(tx: ClubTransaction, termId: string, today: string): Promise<string> {
  const clubId = await currentClub(tx);
  if (!UUID.test(termId) || !DATE.test(today)) throw new MembershipError("id", "notFound", "The term is not in this club");
  const graceDays = await readSetting(tx, clubId, "renewals.graceDays");
  const token = randomBytes(32).toString("base64url");
  const { rows } = await tx.execute(sql`
    insert into renewal_link (club_id, membership_term_id, token_hash, expires_on)
    select t.club_id, t.id, ${hashRenewalToken(token)}, t.end_date + ${graceDays}::int from membership_term t
    where t.club_id = ${clubId} and t.id = ${termId} and t.end_date is not null and t.status in ('active', 'grace')
      and t.end_date + ${graceDays}::int >= ${today}::date and not ${renewed("t")}
    returning id`);
  if (!rows[0]) throw new MembershipError("id", "notFound", "The term can't be renewed by a link");
  return token;
}

/**
 * The term a token opens, or null for anything that isn't a working link: no matching hash in the
 * club, past its expiry, used, or for a term renewed or no longer active or in grace. Every refusal
 * looks the same, so a guessed or changed token learns nothing.
 */
export async function findRenewalLink(tx: ClubTransaction, token: unknown, today: string): Promise<RenewalLinkTerm | null> {
  if (typeof token !== "string" || !TOKEN.test(token) || !DATE.test(today)) return null;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<RenewalLinkTerm>(sql`
    select l.id as "linkId", t.id as "termId", t.person_id as "personId", t.membership_type_id as "membershipTypeId",
      t.end_date::text as "endDate", t.status
    from renewal_link l join membership_term t on t.club_id = l.club_id and t.id = l.membership_term_id
    where l.club_id = ${clubId} and l.token_hash = ${hashRenewalToken(token)} and l.used_at is null and l.expires_on >= ${today}::date
      and t.status in ('active', 'grace') and not ${renewed("t")}`);
  return rows[0] ?? null;
}


/**
 * True when the token's link was used up (its term renewed) within the last `minutes`, so the
 * page can say the renewal is paid straight after checkout; an older used link is simply refused.
 */
export async function renewalLinkUsedRecently(tx: ClubTransaction, token: unknown, minutes = 60): Promise<boolean> {
  if (typeof token !== "string" || !TOKEN.test(token)) return false;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute(sql`
    select 1 from renewal_link where club_id = ${clubId} and token_hash = ${hashRenewalToken(token)}
      and used_at > now() - make_interval(mins => ${minutes}::int)`);
  return rows.length > 0;
}
