// The roster as a tagged PDF (P1-19, docs/specs/roster-export.md), made by the worker (ADR 0017).
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import type { ClubTransaction } from "../../db/index.ts";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { finish, heading, paragraph, table, taggedPdf } from "../pdf/index.ts";
import { currentClub } from "./households.ts";
import { rosterViewerLevel, type RosterFilter } from "./roster.ts";
import type { JobHandler } from "../jobs/index.ts";
import { exportedRoster, headers, latestRosterPdfJob, rosterPdfPath, today, type RosterPdfPayload } from "./roster-export.ts";

/**
 * The roster as a tagged PDF (ADR 0017): a heading, a summary and a table with header cells, holding
 * the same fields and rows as the CSV, with an empty or hidden value "Not shown" as on the screen.
 * It imports PDFKit, so only the worker uses it (ADR 0017), not through the membership index.
 */
export async function rosterPdf(tx: ClubTransaction, viewerPersonId: string | null, filter: RosterFilter = {}): Promise<{ filename: string; pdf: Buffer }> {
  const { fields, rows } = await exportedRoster(tx, viewerPersonId, filter, "pdf");
  const date = await today(tx);
  const { rows: clubs } = await tx.execute<{ name: string }>(sql`select name from club where id = ${await currentClub(tx)}`);
  const clubName = clubs[0]?.name ?? "";
  const translate = createTranslator({ locale: defaultLocale, messages, namespace: "roster" });
  const notShown = translate("notShown");
  const doc = taggedPdf({ title: translate("pdfTitle", { clubName }), layout: fields.length > 4 ? "landscape" : "portrait" });
  heading(doc, translate("title"));
  // The roster screen's sentences: signed out, the one that points to signing in.
  if (!fields.length) paragraph(doc, translate(viewerPersonId ? "nothingShared" : "notShared"));
  else {
    paragraph(doc, translate("pdfSummary", { clubName, date, count: rows.length }));
    if (rows.length) table(doc, fields.map((field) => headers[field]), rows.map((row) => fields.map((field) => row[field] ?? notShown)));
    else paragraph(doc, translate("pdfNoMembers"));
  }
  return { filename: `roster-${date}.pdf`, pdf: await finish(doc) };
}

/**
 * The roster PDF job: makes the PDF as the person sees the roster now and writes it in their folder,
 * named with their roster level, where only the file of their newest job stays. Someone who now has
 * only the public roster gets no PDF: the job fails. The page and the download offer a file only for
 * a completed job, so a file left by a job whose transaction then failed is never sent.
 */
export const rosterPdfJob: JobHandler<RosterPdfPayload> = async ({ id, clubId, tx, payload }) => {
  const level = await rosterViewerLevel(tx, payload.personId);
  if (level === "public") throw new Error("The person may no longer download the roster");
  const path = await rosterPdfPath(tx, clubId, payload.personId, id, level);
  const { pdf } = await rosterPdf(tx, payload.personId, payload.filter);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.partial`, pdf);
  await rename(`${path}.partial`, path);
  // Only the person's newest job keeps its file: a late retry of an older job must not replace a newer PDF.
  const newest = await latestRosterPdfJob(clubId, payload.personId);
  const keep = newest && newest.id !== id ? `${newest.id}.${level}.pdf` : basename(path);
  for (const name of await readdir(dirname(path))) if (name !== keep) await rm(join(dirname(path), name), { force: true });
};
