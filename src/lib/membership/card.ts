// Membership cards (P1-16, docs/specs/membership-cards.md): what a card shows and who may get it,
// built from stored records, and where the worker keeps card PDFs. Relative imports only: the worker
// runs the card PDF job with plain Node.
import { readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import type { ClubTransaction } from "../../db/index.ts";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { findJob, type JobSummary, type RetryPolicy } from "../jobs/index.ts";
import { isModuleOn } from "../modules/state.ts";
import { can } from "../permissions/index.ts";
import { readSetting } from "../settings/index.ts";
import { currentClub } from "./households.ts";

export type MembershipCard = {
  personId: string;
  name: string;
  callSign: string | null;
  typeName: string;
  /** The term's end date (YYYY-MM-DD); null for a term without one. */
  expiresOn: string | null;
  grace: boolean;
  clubName: string;
  clubCallSign: string;
};

// Not named t: the message key check reads only translators made with useTranslations or getTranslations.
const translate = createTranslator({ locale: defaultLocale, messages, namespace: "membershipCard" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The person's card: their name and call sign, and their current term that expires last (one without
 * an end date counts as last), then by type name. Null without a current term or for no one in the club.
 */
export async function membershipCard(tx: ClubTransaction, personId: string): Promise<MembershipCard | null> {
  if (!UUID.test(personId)) return null;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<Omit<MembershipCard, "clubCallSign">>(sql`
    select p.id as "personId", p.name, mr.call_sign as "callSign", mt.name as "typeName",
      t.end_date::text as "expiresOn", t.status = 'grace' as grace, c.name as "clubName"
    from person p
    join club c on c.id = p.club_id
    join membership_term t on t.club_id = p.club_id and t.person_id = p.id and t.status in ('active', 'grace')
    join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
    left join member_record mr on mr.club_id = p.club_id and mr.person_id = p.id
    where p.club_id = ${clubId} and p.id = ${personId}
    order by t.end_date desc nulls first, mt.name, t.id
    limit 1`);
  const card = rows[0];
  return card ? { ...card, clubCallSign: await readSetting(tx, clubId, "club.callSign") } : null;
}

/** The card's lines in reading order after its heading, each "label: value", as the page shows them. */
export function cardLines(card: MembershipCard): { label: string; value: string }[] {
  const date = card.expiresOn
    ? new Intl.DateTimeFormat(defaultLocale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${card.expiresOn}T00:00:00Z`))
    : translate("noExpiry");
  return [
    { label: translate("callSign"), value: card.callSign ?? translate("none") },
    { label: translate("type"), value: card.typeName },
    { label: translate("expires"), value: card.grace ? translate("grace", { date }) : date },
  ];
}

/** The card's heading: the club's name, and its call sign when it has one. */
export const cardHeading = (card: MembershipCard) =>
  card.clubCallSign ? translate("heading", { clubName: card.clubName, callSign: card.clubCallSign }) : card.clubName;

/** Whether the requester may get the person's card: their own, or anyone's with membership.manage, and only while the person has one. */
export async function mayGetCard(tx: ClubTransaction, requesterId: string, personId: string): Promise<boolean> {
  if (!UUID.test(requesterId) || !UUID.test(personId) || !(await isModuleOn(tx, "membership"))) return false;
  if (requesterId !== personId && !(await can(tx, requesterId, "membership.manage"))) return false;
  // The requester must be in the club too: can() is false for a stranger, and so is this for oneself.
  return (await membershipCard(tx, personId)) !== null;
}

export const CARD_PDF_JOB = "membership.card";
export const CARD_PDF_RETRY: RetryPolicy = { limit: 1, delaySeconds: 10 };
export type CardPdfPayload = { requesterId: string; personId: string };
/** How long a made card PDF can be downloaded. */
export const CARD_PDF_HOURS = 24;

/** Each requester's card PDFs have a folder of their own; the file name holds whose card it is. */
export async function cardPdfPath(tx: ClubTransaction, clubId: string, requesterId: string, jobId: string, personId: string): Promise<string> {
  if (![requesterId, jobId, personId].every((id) => UUID.test(id))) throw new TypeError("A card PDF needs a requester, a job and a person that are UUIDs");
  return join(await readSetting(tx, clubId, "uploads.path"), clubId, "card-pdfs", requesterId, `${jobId}.${personId}.pdf`);
}

/** The requester's newest card PDF job, whatever its state, with whose card it is for. */
export async function latestCardPdfJob(clubId: string, requesterId: string): Promise<(JobSummary & { personId: string | null }) | undefined> {
  const job = await findJob(clubId, CARD_PDF_JOB, { requesterId });
  if (!job) return undefined;
  const { payload, ...summary } = job;
  const personId = (payload as Partial<CardPdfPayload> | null)?.personId;
  return { ...summary, personId: typeof personId === "string" && UUID.test(personId) ? personId : null };
}

/**
 * The requester's newest card PDF job, whose card it is (with the name, only while the requester may
 * still get that card) and its file. The file is offered only while under CARD_PDF_HOURS old and while
 * the requester may still get that card; otherwise their folder is emptied.
 */
export async function currentCardPdf(
  tx: ClubTransaction,
  clubId: string,
  requesterId: string,
  now = new Date(),
): Promise<{ job: JobSummary | undefined; personId: string | null; name: string | null; pdf: Buffer | null }> {
  const job = UUID.test(requesterId) ? await latestCardPdfJob(clubId, requesterId) : undefined;
  const personId = job?.personId && (await mayGetCard(tx, requesterId, job.personId)) ? job.personId : null;
  const name = personId ? (await membershipCard(tx, personId))!.name : null;
  if (!job || PENDING.has(job.state)) return { job, personId, name, pdf: null };
  const folder = dirname(await cardPdfPath(tx, clubId, requesterId, job.id, requesterId));
  // A failed or cancelled newest job offers nothing, so an older card is removed too.
  const fresh = (job.finishedAt ?? job.createdAt).getTime() > now.getTime() - CARD_PDF_HOURS * 3600_000;
  const file = job.state === "completed" && personId && fresh ? join(folder, `${job.id}.${personId}.pdf`) : null;
  const pdf = file ? await readFile(file).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error))) : null;
  if (!pdf) await rm(folder, { recursive: true, force: true });
  return { job, personId, name, pdf };
}

// While the newest job may still write its file, the folder is left alone.
const PENDING = new Set(["created", "retry", "active"]);
