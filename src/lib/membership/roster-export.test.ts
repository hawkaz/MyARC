// The roster export (P1-19, docs/specs/roster-export.md): filters and the CSV, which must hold exactly
// what rosterFor lets the viewer see. Sample data only (call signs like N0CALL).
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, membershipTerm, membershipType, person, role, roleGrant, rolePermission, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import type { Permission } from "@/lib/permissions";
import { ROSTER_FIELDS, ROSTER_LEVELS, type RosterField, type RosterLevel } from "@/lib/settings/club-values";
import messages from "../../../messages/en-US.json" with { type: "json" };
import {
  createHousehold,
  createMembershipTerm,
  createMembershipType,
  MembershipError,
  rosterCsv,
  rosterFilterOptions,
  rosterFor,
  setMembershipTermStatus,
  setRosterPreference,
  setRosterVisibility,
  updateMemberContact,
  updateMemberRecord,
  type MembershipTypeInput,
  type RosterFilter,
  type RosterVisibility,
} from ".";
import { parseCsv } from "./import-file.ts";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setSetting } from "@/lib/settings";
import { enqueue, registerHandler, startJobs, stopJobs } from "@/lib/jobs";
import { currentRosterPdf, latestRosterPdfJob, ROSTER_PDF_HOURS, ROSTER_PDF_JOB, rosterPdfPath } from "./roster-export.ts";
import { rosterPdf, rosterPdfJob } from "./roster-pdf.ts";

type StructNode = { role?: string; type?: string; id?: string; scope?: string; headers?: string[]; children?: StructNode[] };
/**
 * The PDF read back with pdf.js, as a screen reader would: metadata, the structure's top-level roles,
 * whether viewers show the title (pdf.js doesn't report it, so from the bytes), the table's rows of tagged cells (each cell's text, spacing removed since cells wrap), page sizes,
 * and all text, spacing removed.
 */
async function readPdf(bytes: Buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const pdf = await task.promise;
  const { info } = (await pdf.getMetadata()) as { info: Record<string, unknown> };
  let text = "";
  const roles: string[] = [];
  const rows: { role: string; text: string; headers: string[] | undefined }[][] = [];
  const sizes: number[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    sizes.push(page.view);
    const marked = new Map<string, string>();
    let open: string | undefined;
    for (const item of (await page.getTextContent({ includeMarkedContent: true })).items) {
      if ("str" in item) {
        text += item.str;
        if (open) marked.set(open, (marked.get(open) ?? "") + item.str);
      } else if (item.type === "beginMarkedContentProps") open = item.id ?? undefined;
      else if (item.type === "endMarkedContent") open = undefined;
    }
    const contentText = (node: StructNode): string => (node.type === "content" ? (marked.get(node.id!) ?? "") : (node.children ?? []).map(contentText).join(""));
    const tree = ((await page.getStructTree()) as StructNode | null)?.children ?? [];
    if (n === 1) roles.push(...tree.map((node) => node.role!));
    for (const tableNode of tree.filter((node) => node.role === "Table")) {
      for (const tr of tableNode.children ?? []) rows.push((tr.children ?? []).map((cell) => ({ role: cell.role!, text: squash(contentText(cell)), headers: cell.headers })));
    }
  }
  const markInfo = (await pdf.getMarkInfo()) as Map<string, boolean> | null;
  await task.destroy();
  return { info, marked: markInfo?.get("Marked"), displayTitle: /\/DisplayDocTitle true/.test(bytes.toString("latin1")), text: squash(text), roles, rows, sizes };
}
const cellsOf = (pdf: Awaited<ReturnType<typeof readPdf>>) => pdf.rows.map((row) => row.map((cell) => cell.text));
const squash = (value: string) => value.replace(/\s+/g, "");

const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const RANK: Record<RosterLevel, number> = { public: 0, members: 1, board: 2 };
const everyone = (level: RosterLevel) => Object.fromEntries(ROSTER_FIELDS.map((field) => [field, level])) as RosterVisibility;
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const type = (name: string, householdAllowed = false): MembershipTypeInput => ({
  name,
  priceCents: 2500,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed,
});

async function addMember(clubId: string, typeId: string, name: string, callSign?: string): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [{ id }] = (await tx.insert(person).values({ clubId, name, email: `${name.split(" ")[0]!.toLowerCase()}@example.org` }).returning({ id: person.id })) as [{ id: string }];
    if (callSign) await updateMemberRecord(tx, actor, id, { callSign, licenseClass: "E" });
    await createMembershipTerm(tx, actor, { personId: id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
    return id;
  });
}
async function addViewer(permissions: Permission[]): Promise<string> {
  return inA(async (tx) => {
    const [{ id }] = (await tx.insert(person).values({ clubId: clubA, name: `Viewer ${permissions.join(" ") || "none"}` }).returning({ id: person.id })) as [{ id: string }];
    if (!permissions.length) return id;
    const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
    await tx.insert(rolePermission).values(permissions.map((permission) => ({ roleId, permission })));
    await tx.insert(roleGrant).values({ roleId, personId: id });
    return id;
  });
}
/** The CSV as header and rows of cells, after checking the byte order mark and line ends. */
async function csvFor(viewer: string | null, filter?: RosterFilter) {
  const { filename, csv } = await inA((tx) => rosterCsv(tx, viewer, filter));
  expect(filename).toMatch(/^roster-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.startsWith("\uFEFF")).toBe(true);
  if (csv !== "\uFEFF") expect(csv.endsWith("\r\n")).toBe(true);
  if (csv === "\uFEFF") return { header: [] as string[], rows: [] as string[][], csv };
  const { header, rows } = parseCsv(csv.slice(1));
  return { header, rows: rows.map((row) => row.cells), csv };
}
const names = async (viewer: string | null, filter?: RosterFilter) => (await inA((tx) => rosterFor(tx, viewer, filter))).rows.map((row) => row.name);

const labels: Record<RosterField, string> = messages.roster.fields;
const classes: Record<string, string> = messages.members.classes;
const pat: Record<RosterField, string> = {
  name: "Pat Sample",
  callSign: "N0PAT",
  licenseClass: messages.members.classes.E,
  membershipType: "Full",
  email: "pat@example.org",
  phone: "555-0100",
  address: "1 Sample Street\nPhoenix AZ",
};
let patId = "";
let full = "";
let family = "";
let household = "";
let viewers: { name: string; id: string | null; level: RosterLevel }[] = [];
let officer = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  full = await inA((tx) => createMembershipType(tx, actor, type("Full")));
  family = await inA((tx) => createMembershipType(tx, actor, type("Family", true)));
  patId = await addMember(clubA, full, "Pat Sample", "N0PAT");
  await inA((tx) => updateMemberContact(tx, actor, patId, { phone: pat.phone, address: pat.address }));
  const gail = await addMember(clubA, family, "Gail Grace", "N0GAL");
  const [term] = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, gail)));
  await inA((tx) => setMembershipTermStatus(tx, actor, term!.id, "grace"));
  household = await inA((tx) => createHousehold(tx, actor, family, gail));
  const otherType = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Full")));
  await addMember(clubB, otherType, "Other Club Member");
  viewers = [
    { name: "signed out", id: null, level: "public" },
    { name: "signed in without directory.view", id: await addViewer([]), level: "public" },
    { name: "a member", id: await addViewer(["directory.view"]), level: "members" },
    { name: "the board", id: await addViewer(["directory.viewAll"]), level: "board" },
  ];
  officer = await addViewer(["directory.view", "membership.view"]);
});

describe("rosterCsv", () => {
  it("holds a field's header and value exactly when rosterFor shows it, for every viewer and every visibility of every field", async () => {
    for (const field of ROSTER_FIELDS) {
      for (const level of ROSTER_LEVELS) {
        await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("public"), [field]: level }));
        for (const viewer of viewers) {
          const label = `${viewer.name}, ${field} ${level}`;
          const expected = ROSTER_FIELDS.filter((f) => f !== field || RANK[viewer.level] >= RANK[level]);
          const roster = await inA((tx) => rosterFor(tx, viewer.id));
          expect(roster.fields, label).toEqual(expected);
          const { header, rows } = await csvFor(viewer.id);
          expect(header, label).toEqual(expected.map((f) => labels[f]));
          const shown = (value: string | null | undefined, f: RosterField) => (f === "licenseClass" && value ? classes[value] : (value ?? ""));
          expect(rows, label).toEqual(roster.rows.map((row) => expected.map((f) => shown(row[f], f))));
          expect(rows, label).toContainEqual(expected.map((f) => pat[f]));
        }
      }
    }
  });

  it("has no header or rows when the viewer sees no field", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("board")));
    for (const viewer of viewers.slice(0, 3)) expect(await csvFor(viewer.id), viewer.name).toMatchObject({ header: [], rows: [] });
  });

  it("leaves a hidden value out for everyone but the board, for every hide choice", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("public")));
    for (const [choice, field] of [["hideEmail", "email"], ["hidePhone", "phone"], ["hideAddress", "address"]] as const) {
      await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false, [choice]: true }));
      for (const viewer of viewers) {
        const { header, rows, csv } = await csvFor(viewer.id);
        const cells = rows.find((row) => row[header.indexOf(labels.name)] === pat.name)!;
        const shown = viewer.level === "board";
        expect(cells[header.indexOf(labels[field])], `${viewer.name}, ${choice}`).toBe(shown ? pat[field] : "");
        expect(csv.includes(pat[field].split("\n")[0]!), `${viewer.name}, ${choice}`).toBe(shown);
      }
    }
    await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false }));
  });

  it("makes a cell that looks like a formula safe, and leaves an empty value empty", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const id = await addMember(clubA, full, "=HYPERLINK(\"http://example.org\")");
    await inA((tx) => updateMemberContact(tx, actor, id, { phone: "+1 555-0101", address: "@home" }));
    const dash = await addMember(clubA, full, "-Dash Sample");
    await inA((tx) => tx.update(person).set({ phone: "\t555-0102", address: "\r1 Sample Road" }).where(eq(person.id, dash)));
    const { csv, header, rows } = await csvFor(viewers[3]!.id);
    expect(csv).toContain(`"'=HYPERLINK(""http://example.org"")"`);
    for (const text of ["'+1 555-0101", "'@home", "'-Dash Sample", "'\t555-0102", "\"'\r1 Sample Road\""]) expect(csv).toContain(text);
    // A cell starts after a comma or a row end; a carriage return before a line feed is only the row end.
    expect(csv).not.toMatch(/(^|,|\r\n)([=+\-@\t]|\r(?!\n))/);
    const gail = rows.find((row) => row[header.indexOf(labels.name)] === "Gail Grace")!;
    expect([gail[header.indexOf(labels.phone)], gail[header.indexOf(labels.address)]]).toEqual(["", ""]);
    for (const member of [id, dash]) {
      const [term] = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, member)));
      await inA((tx) => setMembershipTermStatus(tx, actor, term!.id, "cancelled"));
    }
  });

  it("audits each signed-in download once, with the format, the applied filter and the row count", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const member = viewers[2]!.id!;
    const exports = () => inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "roster.export")).orderBy(auditEntry.seq));
    const before = (await exports()).length;
    const { rows } = await csvFor(member, { membershipTypeId: full, unknown: "x" } as RosterFilter);
    const after = await exports();
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)).toMatchObject({ actor: member, after: { format: "csv", filter: { membershipTypeId: full }, rows: rows.length } });
    await csvFor(null);
    expect((await exports()).length).toBe(before + 1);
    expect((await csvFor(officer)).csv).not.toContain(patId);
  });
});

describe("rosterFor's filter", () => {
  it("filters by the shown membership type, by status and by household", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    expect(await names(officer)).toEqual(["Gail Grace", "Pat Sample"]);
    expect(await names(officer, { membershipTypeId: full })).toEqual(["Pat Sample"]);
    expect(await names(viewers[2]!.id, { membershipTypeId: family })).toEqual(["Gail Grace"]);
    expect(await names(officer, { status: "active" })).toEqual(["Pat Sample"]);
    expect(await names(officer, { status: "grace" })).toEqual(["Gail Grace"]);
    expect(await names(officer, { householdId: household })).toEqual(["Gail Grace"]);
    expect(await names(officer, { householdId: household, status: "active" })).toEqual([]);
    expect(await names(officer, { householdId: randomUUID() })).toEqual([]);
    expect(await names(officer, { membershipTypeId: randomUUID() })).toEqual([]);
  });

  it("refuses a filter the viewer may not use, and an invalid one", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("members"), membershipType: "board" }));
    const member = viewers[2]!.id;
    expect(await fieldError(inA((tx) => rosterFor(tx, member, { membershipTypeId: full })))).toBe("filter:notAllowed");
    expect(await fieldError(inA((tx) => rosterFor(tx, null, { membershipTypeId: full })))).toBe("filter:notAllowed");
    expect(await fieldError(inA((tx) => rosterFor(tx, member, { status: "active" })))).toBe("filter:notAllowed");
    expect(await fieldError(inA((tx) => rosterFor(tx, viewers[3]!.id, { householdId: household })))).toBe("filter:notAllowed");
    expect(await names(officer, { membershipTypeId: full })).toEqual(["Pat Sample"]);
    expect(await fieldError(inA((tx) => rosterFor(tx, officer, { status: "lapsed" as "active" })))).toBe("filter:invalid");
    expect(await fieldError(inA((tx) => rosterFor(tx, officer, { householdId: "not-an-id" })))).toBe("filter:invalid");
    expect(await fieldError(inA((tx) => rosterFor(tx, officer, { membershipTypeId: "1' or '1'='1" })))).toBe("filter:invalid");
    expect(await fieldError(inA((tx) => rosterFor(tx, officer, { householdId: [household] as unknown as string })))).toBe("filter:invalid");
  });

  it("offers each viewer only the filters it may use, with this club's choices", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const options = (viewer: string | null) => inA((tx) => rosterFilterOptions(tx, viewer));
    expect(await options(viewers[2]!.id)).toEqual({ types: [{ id: family, name: "Family" }, { id: full, name: "Full" }], statusAndHousehold: false, households: [] });
    expect(await options(officer)).toEqual({ types: [{ id: family, name: "Family" }, { id: full, name: "Full" }], statusAndHousehold: true, households: [{ id: household, name: "Gail Grace" }] });
    expect(await options(null)).toEqual({ types: null, statusAndHousehold: false, households: [] });
    expect(await options(viewers[1]!.id)).toEqual({ types: null, statusAndHousehold: false, households: [] });
    // A household with no current member, a retired type no member holds, and another club's household aren't offered.
    const nobody = await inA(async (tx) => (await tx.insert(person).values({ clubId: clubA, name: "Nobody Current" }).returning({ id: person.id }))[0]!.id);
    await inA((tx) => createHousehold(tx, actor, family, nobody));
    await inA((tx) => createMembershipType(tx, actor, type("Unheld")));
    const otherType = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Other Family", true)));
    const otherPrimary = await addMember(clubB, otherType, "Other Primary");
    await withClub(clubB, (tx) => createHousehold(tx, actor, otherType, otherPrimary));
    expect((await options(officer)).households).toEqual([{ id: household, name: "Gail Grace" }]);
    expect((await options(officer)).types).toEqual([{ id: family, name: "Family" }, { id: full, name: "Full" }]);
    const unheld = (await inA((tx) => tx.select().from(membershipType).where(eq(membershipType.name, "Unheld"))))[0]!.id;
    expect((await inA((tx) => rosterFilterOptions(tx, officer, unheld))).types).toEqual([{ id: family, name: "Family" }, { id: full, name: "Full" }, { id: unheld, name: "Unheld" }]);
    expect((await inA((tx) => rosterFilterOptions(tx, officer, otherType))).types).toHaveLength(2);
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("members"), membershipType: "public" }));
    expect((await options(null)).types).toHaveLength(2);
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("members"), membershipType: "board" }));
    expect((await options(viewers[2]!.id)).types).toBeNull();
    expect((await options(officer)).types).toHaveLength(2);
  });

  it("matches no one of another club", async () => {
    const allowed = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Family", true)));
    const member = await addMember(clubB, allowed, "Other Family");
    const otherHousehold = await withClub(clubB, (tx) => createHousehold(tx, actor, allowed, member));
    expect(await names(officer, { householdId: otherHousehold })).toEqual([]);
    expect(await names(officer, { membershipTypeId: allowed })).toEqual([]);
  });
});

describe("rosterPdf", () => {
  const asShown = (header: string[], rows: string[][]) => [header, ...rows].map((row, n) => row.map((cell) => squash(n && !cell ? messages.roster.notShown : cell)));

  it("is tagged, in en-US, titled with the club's name, in the design system's font, with a heading, a summary and a table", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const { filename, pdf } = await inA((tx) => rosterPdf(tx, viewers[2]!.id));
    expect(filename).toMatch(/^roster-\d{4}-\d{2}-\d{2}\.pdf$/);
    const read = await readPdf(pdf);
    expect(read).toMatchObject({ marked: true, displayTitle: true, info: { Language: "en-US", Title: "Roster · Sample Club" } });
    expect(read.roles).toEqual(["H1", "P", "Table"]);
    expect(pdf.toString("latin1")).toMatch(/\/BaseFont \/[A-Z]{6}\+AtkinsonHyperlegibleNext/);
    const [header, ...body] = read.rows;
    expect(header!.map((cell) => [cell.role, cell.text])).toEqual(ROSTER_FIELDS.map((field) => ["TH", squash(labels[field])]));
    expect(body).toHaveLength(2);
    for (const row of body) expect(row.every((cell, n) => cell.role === "TD" && cell.headers?.length === 1 && cell.headers[0] === `${header![n]!.headers![0]}`)).toBe(true);
    const [width, height] = read.sizes[0]!.slice(2);
    expect(width).toBeGreaterThan(height!);
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("board"), name: "members", callSign: "members" }));
    const [portraitWidth, portraitHeight] = (await readPdf((await inA((tx) => rosterPdf(tx, viewers[2]!.id))).pdf)).sizes[0]!.slice(2);
    expect(portraitWidth).toBeLessThan(portraitHeight!);
  });

  it("has the CSV's cells, with Not shown for an empty value, for every viewer and every visibility of every field", async () => {
    for (const field of ROSTER_FIELDS) {
      for (const level of ROSTER_LEVELS) {
        await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("public"), [field]: level }));
        for (const viewer of viewers) {
          const { header, rows } = await csvFor(viewer.id);
          const read = await readPdf((await inA((tx) => rosterPdf(tx, viewer.id))).pdf);
          expect(cellsOf(read), `${viewer.name}, ${field} ${level}`).toEqual(asShown(header, rows));
        }
      }
    }
  }, 60_000);

  it("has the CSV's cells for every hide choice and viewer", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("public")));
    for (const choice of ["hideEmail", "hidePhone", "hideAddress"] as const) {
      await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false, [choice]: true }));
      for (const viewer of viewers) {
        const { header, rows } = await csvFor(viewer.id);
        const read = await readPdf((await inA((tx) => rosterPdf(tx, viewer.id))).pdf);
        expect(cellsOf(read), `${viewer.name}, ${choice}`).toEqual(asShown(header, rows));
        expect(read.text.includes(squash(choice === "hideEmail" ? pat.email : choice === "hidePhone" ? pat.phone : pat.address)), `${viewer.name}, ${choice}`).toBe(viewer.level === "board");
      }
    }
    await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false }));
  }, 30_000);

  it("says so when the viewer sees no field or no member matches, and is audited as a PDF", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("board")));
    const none = await readPdf((await inA((tx) => rosterPdf(tx, viewers[2]!.id))).pdf);
    expect(none.text).toContain(squash(messages.roster.nothingShared));
    expect(none.roles).toEqual(["H1", "P"]);
    expect((await readPdf((await inA((tx) => rosterPdf(tx, null))).pdf)).text).toContain(squash(messages.roster.notShared));
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const empty = await readPdf((await inA((tx) => rosterPdf(tx, officer, { householdId: randomUUID() }))).pdf);
    expect(empty.text).toContain(squash(messages.roster.pdfNoMembers));
    expect(empty.roles).toEqual(["H1", "P", "P"]);
    const [last] = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "roster.export")).orderBy(desc(auditEntry.seq)).limit(1));
    expect(last).toMatchObject({ actor: officer, after: { format: "pdf", rows: 0 } });
  });
});

describe("rosterPdfJob and currentRosterPdf", () => {
  // A real worker runs the jobs, so their state is what the page and the download see.
  const made = async (personId: string, filter: RosterFilter = {}) => {
    const id = await enqueue(clubA, ROSTER_PDF_JOB, { personId, filter }, { retry: { limit: 0 } });
    for (let i = 0; i < 100; i++) {
      const job = await latestRosterPdfJob(clubA, personId);
      if (job?.id === id && ["completed", "failed"].includes(job.state)) return job;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("The roster PDF job didn't finish");
  };
  const current = (personId: string, now?: Date) => inA((tx) => currentRosterPdf(tx, clubA, personId, now));

  beforeAll(async () => {
    await setSetting(clubA, "uploads.path", mkdtempSync(join(tmpdir(), "myarc-roster-pdf-")));
    await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
    await registerHandler(ROSTER_PDF_JOB, rosterPdfJob, { limit: 0 });
  });
  afterAll(() => stopJobs());

  it("makes the person's PDF with their filter, in their own folder, and offers it for a day only", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const member = viewers[2]!.id!;
    expect(await current(member)).toEqual({ job: undefined, pdf: null });
    const job = await made(member, { membershipTypeId: full });
    expect(job.state).toBe("completed");
    const { pdf } = (await current(member))!;
    expect(cellsOf(await readPdf(pdf!)).slice(1)).toEqual([ROSTER_FIELDS.map((field) => squash(pat[field]))]);
    const path = await inA((tx) => rosterPdfPath(tx, clubA, member, job.id, "members"));
    expect(path).toContain(join("roster-pdfs", member, `${job.id}.members.pdf`));
    // Another person has no PDF, and a day later this one is gone from the server.
    expect((await current(viewers[3]!.id!))!.pdf).toBeNull();
    expect((await current(member, new Date(Date.now() + (ROSTER_PDF_HOURS + 1) * 3600_000)))!.pdf).toBeNull();
    expect(existsSync(dirname(path))).toBe(false);
    await expect(inA((tx) => rosterPdfPath(tx, clubA, member, "../../etc", "members"))).rejects.toThrow(TypeError);
    await expect(inA((tx) => rosterPdfPath(tx, clubA, member, job.id, "public"))).rejects.toThrow(TypeError);
  });

  it("offers a PDF only at the level it was made at, and fails the job for a refused filter or the public roster", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const demoted = await addViewer(["directory.view", "directory.viewAll"]);
    await made(demoted);
    expect((await current(demoted))!.pdf).not.toBeNull();
    // No longer the board: the board's PDF, with hidden values, is not offered and is removed.
    await inA((tx) => tx.delete(rolePermission).where(and(eq(rolePermission.roleId, tx.select({ id: roleGrant.roleId }).from(roleGrant).where(eq(roleGrant.personId, demoted)).limit(1)), eq(rolePermission.permission, "directory.viewAll"))));
    expect((await current(demoted))!.pdf).toBeNull();
    expect((await made(demoted, { status: "active" })).state).toBe("failed");
    const guest = viewers[1]!.id!;
    const audits = () => inA(async (tx) => (await tx.select().from(auditEntry).where(and(eq(auditEntry.action, "roster.export"), eq(auditEntry.actor, guest)))).length);
    const before = await audits();
    expect(await current(guest)).toBeNull();
    expect((await made(guest)).state).toBe("failed");
    expect(await audits()).toBe(before);
  });

  it("leaves a newer job's PDF alone when an older job finishes late", async () => {
    const member = viewers[3]!.id!;
    const newest = await made(member);
    await inA((tx) => rosterPdfJob({ id: randomUUID(), name: ROSTER_PDF_JOB, clubId: clubA, attempt: 2, tx, payload: { personId: member, filter: {} } }));
    expect((await current(member))!.job?.id).toBe(newest.id);
    expect((await current(member))!.pdf).not.toBeNull();
  });
});
