// The membership card as a tagged PDF (P1-16, docs/specs/membership-cards.md), made by the worker
// (ADR 0017). It imports PDFKit, so it isn't in the membership index.
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { createTranslator } from "next-intl";
import type { ClubTransaction } from "../../db/index.ts";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { recordAudit } from "../audit/index.ts";
import { deriveClubColors, fixedTokens } from "../branding/theme.ts";
import type { JobHandler } from "../jobs/index.ts";
import { artifact, BODY, BOLD, finish, taggedPdf, type TaggedPdf } from "../pdf/index.ts";
import { readSetting } from "../settings/index.ts";
import { readUpload } from "../uploads/index.ts";
import { currentClub } from "./households.ts";
import { cardHeading, cardLines, cardPdfPath, latestCardPdfJob, mayGetCard, membershipCard, type CardPdfPayload } from "./card.ts";

// Wallet size, 3.375 by 2.125 inches, at the page's top-left margin.
const CARD = { x: 54, y: 54, width: 243, height: 153, band: 44, pad: 10 };
const LOGO = 32;

const tagged = (doc: TaggedPdf, role: "H1" | "P", draw: () => void) => doc.addStructure(doc.struct(role, {}, draw));

/** The person's card, or null without one. */
export async function cardPdf(tx: ClubTransaction, personId: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const card = await membershipCard(tx, personId);
  if (!card) return null;
  const clubId = await currentClub(tx);
  const translate = createTranslator({ locale: defaultLocale, messages, namespace: "membershipCard" });
  const doc = taggedPdf({ title: translate("pdfTitle", { clubName: card.clubName }) });
  // Paper is light: the light theme's header colors, or, with no secondary color, the brand's fill and its text color, also contrast-checked (#25).
  const colors = await readSetting(tx, clubId, "club.colors");
  const light = deriveClubColors({ primary: colors.primary || undefined, secondary: colors.secondary || undefined }).light;
  const [bandColor, onBand] = light.header ? [light.header, light["on-header"]!] : [light.brand, light["on-brand"]];
  const { x, y, width, pad } = CARD;
  const logo = await readSetting(tx, clubId, "club.logo");
  // The logo is checked against the header color only (club branding), so it goes on a header band, never the brand fallback.
  const logoBytes = logo && light.header && logo.type !== "image/webp" ? await readUpload(tx, clubId, logo.file) : null;
  const textX = x + pad + (logoBytes ? LOGO + pad : 0);
  const textWidth = x + width - pad - textX;
  const bodyWidth = width - 2 * pad;
  const title = cardHeading(card);
  const lines = cardLines(card).map((line) => translate("line", line));
  // Nothing is cut short, so a screen reader reads every value whole: a long value makes the card taller than wallet size.
  const titleHeight = doc.font(BOLD).fontSize(12).heightOfString(title, { width: textWidth });
  const band = Math.max(CARD.band, titleHeight + 12);
  const nameHeight = doc.font(BOLD).fontSize(13).heightOfString(card.name, { width: bodyWidth });
  const linesHeight = lines.reduce((sum, line) => sum + doc.font(BODY).fontSize(10).heightOfString(line, { width: bodyWidth }), 0);
  const height = Math.max(CARD.height, band + 8 + nameHeight + 4 + linesHeight + pad);
  artifact(doc, () => {
    doc.save().rect(x, y, width, band).fill(bandColor).restore();
    doc.save().lineWidth(0.75).dash(4, { space: 3 }).strokeColor("#6b6b6b").rect(x, y, width, height).stroke().undash().restore();
  });
  if (logo && logoBytes) doc.addStructure(doc.struct("Figure", { alt: logo.alt }, () => doc.image(logoBytes, x + pad, y + (band - LOGO) / 2, { fit: [LOGO, LOGO], align: "center", valign: "center" })));
  doc.fillColor(onBand).font(BOLD).fontSize(12);
  tagged(doc, "H1", () => doc.text(title, textX, y + (band - titleHeight) / 2, { width: textWidth }));
  doc.fillColor(fixedTokens.light.ink).font(BOLD).fontSize(13);
  tagged(doc, "P", () => doc.text(card.name, x + pad, y + band + 8, { width: bodyWidth }));
  doc.font(BODY).fontSize(10).moveDown(0.3);
  for (const line of lines) tagged(doc, "P", () => doc.text(line, x + pad, doc.y, { width: bodyWidth }));
  const slug = (card.callSign ?? card.name).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "member";
  return { filename: `membership-card-${slug}.pdf`, pdf: await finish(doc) };
}

/**
 * The card PDF job: makes the card while the requester may get it, writes it in their folder, where
 * only the file of their newest job stays, and audits it. A refused job fails and writes nothing.
 */
export const cardPdfJob: JobHandler<CardPdfPayload> = async ({ id, clubId, tx, payload }) => {
  const { requesterId, personId } = payload;
  if (!(await mayGetCard(tx, requesterId, personId))) throw new Error("The requester may not get this card");
  const path = await cardPdfPath(tx, clubId, requesterId, id, personId);
  const { pdf } = (await cardPdf(tx, personId))!;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.partial`, pdf);
  await rename(`${path}.partial`, path);
  await recordAudit(tx, { actor: requesterId, action: "membership.card", targetType: "person", targetId: personId });
  // Only the requester's newest job keeps its file: a late retry of an older job must not replace a newer card.
  const newest = await latestCardPdfJob(clubId, requesterId);
  const names = await readdir(dirname(path));
  const keep = newest && newest.id !== id ? names.find((name) => name.startsWith(`${newest.id}.`) && name.endsWith(".pdf")) : basename(path);
  for (const name of names) if (name !== keep) await rm(join(dirname(path), name), { force: true });
};
