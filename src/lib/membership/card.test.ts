// Membership cards (P1-16, docs/specs/membership-cards.md): what a card shows, who may get it, the
// tagged PDF read back as a screen reader would, and the worker job. Sample data only (N0CALL).
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, membershipTerm, person, role, roleGrant, rolePermission, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { deriveClubColors } from "@/lib/branding/theme";
import { enqueue, registerHandler, startJobs, stopJobs } from "@/lib/jobs";
import { setModuleEnabled } from "@/lib/modules";
import type { Permission } from "@/lib/permissions";
import { setSetting } from "@/lib/settings";
import { saveUpload } from "@/lib/uploads";
import { createMembershipTerm, createMembershipType, setMembershipTermStatus, updateMemberRecord, type MembershipTypeInput } from ".";
import { CARD_PDF_HOURS, CARD_PDF_JOB, cardHeading, cardLines, cardPdfPath, currentCardPdf, latestCardPdfJob, mayGetCard, membershipCard } from "./card.ts";
import { cardPdf, cardPdfJob } from "./card-pdf.ts";

type StructNode = { role?: string; type?: string; id?: string; alt?: string; children?: StructNode[] };
const squash = (value: string) => value.replace(/\s+/g, "");

/** The PDF read back with pdf.js: metadata, the structure's roles and alt texts, each tagged element's text in order, the fill colors, and all text. */
async function readPdf(bytes: Buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const pdf = await task.promise;
  const { info } = (await pdf.getMetadata()) as { info: Record<string, unknown> };
  const page = await pdf.getPage(1);
  const marked = new Map<string, string>();
  let open: string | undefined;
  let text = "";
  for (const item of (await page.getTextContent({ includeMarkedContent: true })).items) {
    if ("str" in item) {
      text += item.str;
      if (open) marked.set(open, (marked.get(open) ?? "") + item.str);
    } else if (item.type === "beginMarkedContentProps") open = item.id ?? undefined;
    else if (item.type === "endMarkedContent") open = undefined;
  }
  const contentText = (node: StructNode): string => (node.type === "content" ? (marked.get(node.id!) ?? "") : (node.children ?? []).map(contentText).join(""));
  const tree = ((await page.getStructTree()) as StructNode | null)?.children ?? [];
  const ops = await page.getOperatorList();
  const fills = ops.fnArray.flatMap((fn, n) => (fn === pdfjs.OPS.setFillRGBColor ? [String(ops.argsArray[n][0]).toLowerCase()] : []));
  const markInfo = (await pdf.getMarkInfo()) as Map<string, boolean> | null;
  await task.destroy();
  return {
    info,
    marked: markInfo?.get("Marked"),
    displayTitle: /\/DisplayDocTitle true/.test(bytes.toString("latin1")),
    elements: tree.map((node) => ({ role: node.role, alt: node.alt, text: contentText(node) })),
    fills,
    text: squash(text),
  };
}

const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const type = (name: string, termMonths: number | null = 12): MembershipTypeInput => ({
  name,
  priceCents: 2500,
  termMonths,
  renewalModel: termMonths === null ? "anniversary" : "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
});

async function addPerson(clubId: string, name: string, permissions: Permission[] = []): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [{ id }] = (await tx.insert(person).values({ clubId, name }).returning({ id: person.id })) as [{ id: string }];
    if (permissions.length) {
      const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
      await tx.insert(rolePermission).values(permissions.map((permission) => ({ roleId, permission })));
      await tx.insert(roleGrant).values({ roleId, personId: id });
    }
    return id;
  });
}
const addTerm = (clubId: string, personId: string, typeId: string, status: "active" | "grace" | "pending" | "lapsed" = "active") =>
  withClub(clubId, async (tx) => {
    const id = await createMembershipTerm(tx, actor, { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: status === "pending" ? "pending" : "active" });
    if (status === "lapsed" || status === "grace") await setMembershipTermStatus(tx, actor, id, status);
    return id;
  });

let full = "";
let life = "";
let pat = "";
let lee = "";
let manager = "";
let viewer = "";
let nobody = "";
let pending = "";
let stranger = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  full = await inA((tx) => createMembershipType(tx, actor, type("Full")));
  life = await inA((tx) => createMembershipType(tx, actor, type("Life", null)));
  pat = await addPerson(clubA, "Pat Sample");
  await inA((tx) => updateMemberRecord(tx, actor, pat, { callSign: "N0CALL" }));
  await addTerm(clubA, pat, full);
  lee = await addPerson(clubA, "Lee Sample");
  await addTerm(clubA, lee, full, "grace");
  manager = await addPerson(clubA, "Morgan Manager", ["membership.manage"]);
  viewer = await addPerson(clubA, "Vic Viewer", ["membership.view"]);
  nobody = await addPerson(clubA, "Nat Nobody");
  pending = await addPerson(clubA, "Pending Sample");
  await addTerm(clubA, pending, full, "pending");
  await addTerm(clubA, pending, life, "lapsed");
  const otherType = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Full")));
  stranger = await addPerson(clubB, "Other Club Member", ["membership.manage"]);
  await addTerm(clubB, stranger, otherType);
});

describe("membershipCard", () => {
  it("shows the name, call sign, type and expiry of the current term, with the club's name and call sign", async () => {
    await setSetting(clubA, "club.callSign", "W0ABC");
    const card = await inA((tx) => membershipCard(tx, pat));
    expect(card).toMatchObject({ personId: pat, name: "Pat Sample", callSign: "N0CALL", typeName: "Full", grace: false, clubName: "Sample Radio Club", clubCallSign: "W0ABC" });
    expect(card!.expiresOn).toMatch(/^\d{4}-12-31$/);
    expect(await inA((tx) => membershipCard(tx, lee))).toMatchObject({ callSign: null, grace: true });
  });

  it("chooses the current term that expires last, one without an end date counting as last", async () => {
    const both = await addPerson(clubA, "Both Sample");
    await addTerm(clubA, both, full);
    expect((await inA((tx) => membershipCard(tx, both)))!.typeName).toBe("Full");
    await addTerm(clubA, both, life);
    expect(await inA((tx) => membershipCard(tx, both))).toMatchObject({ typeName: "Life", expiresOn: null });
    // Two terms ending the same day: by type name.
    const two = await addPerson(clubA, "Two Sample");
    const associate = await inA((tx) => createMembershipType(tx, actor, type("Associate")));
    await addTerm(clubA, two, full);
    await addTerm(clubA, two, associate);
    expect((await inA((tx) => membershipCard(tx, two)))!.typeName).toBe("Associate");
  });

  it("is null without a current term, for an ID that isn't a UUID and for a person of another club", async () => {
    expect(await inA((tx) => membershipCard(tx, pending))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, nobody))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, "not-a-uuid"))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, stranger))).toBeNull();
  });
});

describe("cardLines and cardHeading", () => {
  it("give the card's heading and its lines in reading order, saying None, No expiry date and grace when they apply", async () => {
    const card = (await inA((tx) => membershipCard(tx, pat)))!;
    expect(cardHeading(card)).toBe("Sample Radio Club · W0ABC");
    expect(cardHeading({ ...card, clubCallSign: "" })).toBe("Sample Radio Club");
    const year = card.expiresOn!.slice(0, 4);
    expect(cardLines(card)).toEqual([
      { label: "Call sign", value: "N0CALL" },
      { label: "Membership type", value: "Full" },
      { label: "Expires", value: `December 31, ${year}` },
    ]);
    expect(cardLines({ ...card, callSign: null, expiresOn: null }).map((line) => line.value)).toEqual(["None", "Full", "No expiry date"]);
    expect(cardLines({ ...card, grace: true })[2]!.value).toBe(`December 31, ${year}, in grace period`);
  });
});

describe("mayGetCard", () => {
  it("lets a member get only their own card and the membership manager anyone's", async () => {
    const may = (requester: string, subject: string) => inA((tx) => mayGetCard(tx, requester, subject));
    expect(await may(pat, pat)).toBe(true);
    expect(await may(lee, lee)).toBe(true);
    expect(await may(pat, lee)).toBe(false);
    expect(await may(lee, pat)).toBe(false);
    expect(await may(manager, pat)).toBe(true);
    expect(await may(manager, lee)).toBe(true);
    expect(await may(viewer, pat)).toBe(false);
    expect(await may(nobody, pat)).toBe(false);
    expect(await may(stranger, pat)).toBe(false);
    expect(await may(stranger, stranger)).toBe(false);
    expect(await may(manager, stranger)).toBe(false);
    // No card, no one gets it; nor with the membership module off.
    expect(await may(manager, pending)).toBe(false);
    expect(await may(pending, pending)).toBe(false);
    await inA((tx) => setModuleEnabled(tx, actor, "membership", false));
    expect(await may(pat, pat)).toBe(false);
    expect(await may(manager, pat)).toBe(false);
    await inA((tx) => setModuleEnabled(tx, actor, "membership", true));
  });
});

describe("cardPdf", () => {
  it("is tagged, in en-US, titled with the club's name, in the design system's font, with the card's heading and lines in order", async () => {
    await setSetting(clubA, "club.colors", { primary: "", secondary: "#8c1d2f" });
    const { filename, pdf } = (await inA((tx) => cardPdf(tx, pat)))!;
    expect(filename).toBe("membership-card-n0call.pdf");
    const read = await readPdf(pdf);
    expect(read).toMatchObject({ marked: true, displayTitle: true, info: { Language: "en-US", Title: "Membership card · Sample Radio Club" } });
    expect(pdf.toString("latin1")).toMatch(/\/BaseFont \/[A-Z]{6}\+AtkinsonHyperlegibleNext/);
    const card = (await inA((tx) => membershipCard(tx, pat)))!;
    const year = card.expiresOn!.slice(0, 4);
    expect(read.elements).toEqual([
      { role: "H1", alt: undefined, text: "Sample Radio Club · W0ABC" },
      { role: "P", alt: undefined, text: "Pat Sample" },
      { role: "P", alt: undefined, text: "Call sign: N0CALL" },
      { role: "P", alt: undefined, text: "Membership type: Full" },
      { role: "P", alt: undefined, text: `Expires: December 31, ${year}` },
    ]);
    // Everything drawn besides the tagged text is an artifact: the page's text is the elements' text.
    expect(read.text).toBe(squash(read.elements.map((element) => element.text).join("")));
    // The band is the club's header color and the heading's text its contrast-checked pair.
    const { header, "on-header": onHeader } = deriveClubColors({ secondary: "#8c1d2f" }).light;
    expect(read.fills).toEqual(expect.arrayContaining([header, onHeader]));
  });

  it("says None without a call sign, No expiry date without an end date, and marks a grace term", async () => {
    await setSetting(clubA, "club.callSign", "");
    const lifer = await addPerson(clubA, "Lou Life");
    await addTerm(clubA, lifer, life);
    const { filename, pdf } = (await inA((tx) => cardPdf(tx, lifer)))!;
    expect(filename).toBe("membership-card-lou-life.pdf");
    expect((await readPdf(pdf)).elements.map((element) => element.text)).toEqual(["Sample Radio Club", "Lou Life", "Call sign: None", "Membership type: Life", "Expires: No expiry date"]);
    const grace = await readPdf((await inA((tx) => cardPdf(tx, lee)))!.pdf);
    expect(grace.elements.at(-1)!.text).toMatch(/^Expires: December 31, \d{4}, in grace period$/);
    expect(await inA((tx) => cardPdf(tx, pending))).toBeNull();
    await setSetting(clubA, "club.callSign", "W0ABC");
  });

  it("keeps a long name and type whole, making the card taller rather than cutting them short", async () => {
    const name = "Alexandra Bartholomew-Christensen de la Sample-Montgomery Junior";
    const long = await addPerson(clubA, name);
    const typeId = await inA((tx) => createMembershipType(tx, actor, type("Lifetime honorary member with full voting rights")));
    await addTerm(clubA, long, typeId);
    const read = await readPdf((await inA((tx) => cardPdf(tx, long)))!.pdf);
    expect(read.elements.map((element) => squash(element.text)).slice(1, 3)).toEqual([squash(name), squash("Call sign: None")]);
    expect(read.text).toContain(squash("Membership type: Lifetime honorary member with full voting rights"));
  });

  it("uses the brand's colors without a secondary color, leaving the logo off, and shows a PNG logo on a header band as a figure with its alt text", async () => {
    await setSetting(clubA, "club.colors", { primary: "#1d4f8c", secondary: "" });
    await setSetting(clubA, "uploads.path", mkdtempSync(join(tmpdir(), "myarc-card-logo-")));
    // A 1 by 1 PNG.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const file = await inA((tx) => saveUpload(tx, clubA, "logo", png, "image/png"));
    await setSetting(clubA, "club.logo", { file, type: "image/png", alt: "Sample Radio Club logo" });
    const read = await readPdf((await inA((tx) => cardPdf(tx, pat)))!.pdf);
    // The logo is checked against the header color only, so it stays off the brand band.
    expect(read.elements[0]!.role).toBe("H1");
    const { brand, "on-brand": onBrand } = deriveClubColors({ primary: "#1d4f8c" }).light;
    expect(read.fills).toEqual(expect.arrayContaining([brand, onBrand]));
    await setSetting(clubA, "club.colors", { primary: "#1d4f8c", secondary: "#8c1d2f" });
    const withHeader = await readPdf((await inA((tx) => cardPdf(tx, pat)))!.pdf);
    expect(withHeader.elements.slice(0, 2).map(({ role, alt }) => ({ role, alt }))).toEqual([
      { role: "Figure", alt: "Sample Radio Club logo" },
      { role: "H1", alt: undefined },
    ]);
    // A WebP logo is left off: PDFKit draws only PNG and JPEG.
    await setSetting(clubA, "club.logo", { file, type: "image/webp", alt: "Sample Radio Club logo" });
    expect((await readPdf((await inA((tx) => cardPdf(tx, pat)))!.pdf)).elements[0]!.role).toBe("H1");
    // The logo setting has no stored empty value, so the test removes it.
    await inA((tx) => tx.delete(setting).where(eq(setting.key, "club.logo")));
    await setSetting(clubA, "club.colors", { primary: "", secondary: "" });
  });
});

describe("cardPdfJob and currentCardPdf", () => {
  // A real worker runs the jobs, so their state is what the pages and the download see.
  const made = async (requesterId: string, personId: string) => {
    const id = await enqueue(clubA, CARD_PDF_JOB, { requesterId, personId }, { retry: { limit: 0 } });
    for (let i = 0; i < 100; i++) {
      const job = await latestCardPdfJob(clubA, requesterId);
      if (job?.id === id && ["completed", "failed"].includes(job.state)) return job;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("The card PDF job didn't finish");
  };
  const current = (requesterId: string, now?: Date) => inA((tx) => currentCardPdf(tx, clubA, requesterId, now));
  const folderOf = async (requesterId: string) => dirname(await inA((tx) => cardPdfPath(tx, clubA, requesterId, randomUUID(), requesterId)));
  const audits = (requesterId: string) => inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "membership.card"), eq(auditEntry.actor, requesterId))).orderBy(auditEntry.seq));

  beforeAll(async () => {
    await setSetting(clubA, "uploads.path", mkdtempSync(join(tmpdir(), "myarc-card-pdf-")));
    await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
    await registerHandler(CARD_PDF_JOB, cardPdfJob, { limit: 0 });
  });
  afterAll(() => stopJobs());

  it("makes a member's own card in their folder, audited, and offers it to them for a day only", async () => {
    expect(await current(pat)).toEqual({ job: undefined, personId: null, name: null, pdf: null });
    const job = await made(pat, pat);
    expect(job.state).toBe("completed");
    const { pdf, personId, name } = await current(pat);
    expect({ personId, name }).toEqual({ personId: pat, name: "Pat Sample" });
    expect((await readPdf(pdf!)).text).toContain(squash("Call sign: N0CALL"));
    expect((await audits(pat)).map((entry) => [entry.targetType, entry.targetId])).toEqual([["person", pat]]);
    const path = await inA((tx) => cardPdfPath(tx, clubA, pat, job.id, pat));
    expect(path).toContain(join("card-pdfs", pat, `${job.id}.${pat}.pdf`));
    // Another member sees nothing of it, and a day later it is gone from the server.
    expect((await current(lee)).pdf).toBeNull();
    expect((await current(pat, new Date(Date.now() + (CARD_PDF_HOURS + 1) * 3600_000))).pdf).toBeNull();
    expect(existsSync(dirname(path))).toBe(false);
    await expect(inA((tx) => cardPdfPath(tx, clubA, pat, "../../etc", pat))).rejects.toThrow(TypeError);
  });

  it("fails a member's job for another member's card, and anyone's without membership.manage, writing nothing", async () => {
    for (const [requester, subject] of [
      [pat, lee],
      [viewer, pat],
      [nobody, pat],
      [manager, pending],
      // The membership manager of another club.
      [stranger, pat],
    ] as const) {
      expect((await made(requester, subject)).state, `${requester} for ${subject}`).toBe("failed");
      // Nothing of the refused card reaches the requester, not even whose it is.
      expect(await current(requester), `${requester} for ${subject}`).toMatchObject({ personId: null, name: null, pdf: null });
      expect(existsSync(await folderOf(requester)), `${requester}'s folder`).toBe(false);
    }
    expect(await audits(viewer)).toEqual([]);
    expect(await audits(nobody)).toEqual([]);
    expect(await audits(manager)).toEqual([]);
    expect(await audits(stranger)).toEqual([]);
    expect(await audits(pat)).toHaveLength(1);
  }, 30_000);

  it("lets the membership manager print any member's card, and stops offering it once they lose membership.manage", { timeout: 15_000 }, async () => {
    const printer = await addPerson(clubA, "Pris Printer", ["membership.manage"]);
    expect((await made(printer, lee)).state).toBe("completed");
    const made1 = await current(printer);
    expect({ personId: made1.personId, name: made1.name }).toEqual({ personId: lee, name: "Lee Sample" });
    expect((await readPdf(made1.pdf!)).text).toContain(squash("Lee Sample"));
    expect((await audits(printer)).map((entry) => [entry.targetType, entry.targetId])).toEqual([["person", lee]]);
    // A second card replaces the first: one file stays.
    const second = await made(printer, pat);
    expect(readdirSync(await folderOf(printer))).toEqual([`${second.id}.${pat}.pdf`]);
    // Asked again, the job names whose card it is in whatever state it is in, while the manager may get it.
    const third = await enqueue(clubA, CARD_PDF_JOB, { requesterId: printer, personId: lee }, { retry: { limit: 0 } });
    expect(await current(printer)).toMatchObject({ personId: lee, name: "Lee Sample" });
    await expect.poll(async () => (await latestCardPdfJob(clubA, printer))?.id === third && (await latestCardPdfJob(clubA, printer))?.state, { timeout: 10_000 }).toBe("completed");
    await inA((tx) => tx.delete(roleGrant).where(eq(roleGrant.personId, printer)));
    expect(await current(printer)).toMatchObject({ personId: null, name: null, pdf: null });
    expect(existsSync(await folderOf(printer))).toBe(false);
  });

  it("stops offering a card once its member has no current term, and leaves a newer job's card alone when an older job finishes late", async () => {
    const short = await addPerson(clubA, "Sam Short");
    const termId = await addTerm(clubA, short, full);
    await made(short, short);
    expect((await current(short)).pdf).not.toBeNull();
    await inA((tx) => setMembershipTermStatus(tx, actor, termId, "lapsed"));
    expect((await current(short)).pdf).toBeNull();
    expect(existsSync(await folderOf(short))).toBe(false);
    const newest = await made(manager, pat);
    await inA((tx) => cardPdfJob({ id: randomUUID(), name: CARD_PDF_JOB, clubId: clubA, attempt: 2, tx, payload: { requesterId: manager, personId: lee } }));
    const now = await current(manager);
    expect(now.job?.id).toBe(newest.id);
    expect(now.personId).toBe(pat);
    expect(readdirSync(await folderOf(manager))).toEqual([`${newest.id}.${pat}.pdf`]);
    expect(await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, short)))).toHaveLength(1);
  }, 15_000);
});
