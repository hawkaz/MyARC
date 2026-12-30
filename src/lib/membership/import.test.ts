import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, memberImport, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  createMemberImport,
  getMemberImport,
  ImportFileError,
  listImportMappings,
  listMemberImports,
  MAX_IMPORT_BYTES,
  MembershipError,
  saveImportMapping,
  setImportMapping,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);
const problem = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) =>
      error instanceof MembershipError ? `${error.field}:${error.code}` : error instanceof ImportFileError ? `file:${error.code}` : String(error),
  );
const file = (text: string) => Buffer.from(text, "utf8");
let manager = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  manager = await inA(async (tx) => (await tx.insert(person).values({ clubId: clubA, name: "Pat Manager" }).returning({ id: person.id }))[0]!.id);
});

describe("member imports", () => {
  it("keeps an uploaded file as a draft with its header and rows", async () => {
    const id = await inA((tx) => createMemberImport(tx, manager, " roster.csv ", file("Name,Call\r\nSam Sample,N0CALL\r\n")));
    const found = await inA((tx) => getMemberImport(tx, id));
    expect(found).toMatchObject({
      fileName: "roster.csv",
      header: ["Name", "Call"],
      rows: [{ line: 2, cells: ["Sam Sample", "N0CALL"] }],
      mapping: {},
      status: "draft",
      counts: null,
      problems: [],
      createdBy: manager,
    });
    const [listed] = await inA((tx) => listMemberImports(tx));
    expect(listed).toMatchObject({ id, fileName: "roster.csv", status: "draft", rowCount: 1, counts: null });
    expect(listed).not.toHaveProperty("rows");
    expect(listed).not.toHaveProperty("header");
  });

  it("refuses a file that is too big or can't be read, and saves nothing", async () => {
    expect(await problem(inA((tx) => createMemberImport(tx, manager, "big.csv", Buffer.alloc(MAX_IMPORT_BYTES + 1, "a"))))).toBe("file:tooBig");
    expect(await problem(inA((tx) => createMemberImport(tx, manager, "bad.csv", file('Name\n"open'))))).toBe("file:unclosedQuote");
    expect(await problem(inA((tx) => createMemberImport(tx, manager, "roster.xlsx", Buffer.from("504b030414000600", "hex"))))).toBe("file:notCsv");
    expect(await problem(inA((tx) => createMemberImport(tx, manager, "roster.csv", Buffer.from("Name\u0000\nA"))))).toBe("file:notCsv");
    expect(await inA((tx) => listMemberImports(tx))).toHaveLength(1);
  });

  it("sets a draft's matching, dropping unknown fields, and refuses one without a name column", async () => {
    const id = await inA((tx) => createMemberImport(tx, manager, "roster.csv", file("Name,Call\nSam Sample,N0CALL\n")));
    await inA((tx) => setImportMapping(tx, id, { name: "Name", callSign: "Call", password: "Call", email: "" }));
    expect((await inA((tx) => getMemberImport(tx, id)))!.mapping).toEqual({ name: "Name", callSign: "Call" });
    expect(await problem(inA((tx) => setImportMapping(tx, id, { callSign: "Call" })))).toBe("file:mapping");
    expect(await problem(inA((tx) => setImportMapping(tx, id, { name: "Full name" })))).toBe("file:mapping");
    expect(await problem(inA((tx) => setImportMapping(tx, randomUUID(), { name: "Name" })))).toBe("id:notFound");
    // The list is newest first.
    expect((await inA((tx) => listMemberImports(tx)))[0]!.id).toBe(id);
    await inA((tx) => tx.update(memberImport).set({ status: "queued" }).where(eq(memberImport.id, id)));
    expect(await problem(inA((tx) => setImportMapping(tx, id, { name: "Name" })))).toBe("status:notDraft");
  });

  it("keeps imports apart by club", async () => {
    const [mine] = await inA((tx) => listMemberImports(tx));
    expect(await inB((tx) => getMemberImport(tx, mine!.id))).toBeNull();
    expect(await inB((tx) => listMemberImports(tx))).toEqual([]);
    expect(await problem(inB((tx) => setImportMapping(tx, mine!.id, { name: "Name" })))).toBe("id:notFound");
    expect(await problem(inB((tx) => createMemberImport(tx, manager, "x.csv", file("Name\nA\n"))))).toBe("personId:notFound");
  });
});

describe("saved matchings", () => {
  it("saves, replaces by name and lists by name, audited", async () => {
    const id = await inA((tx) => saveImportMapping(tx, manager, " Old system ", { name: "Member", callSign: "Call", bogus: "x" }));
    await inA((tx) => saveImportMapping(tx, manager, "Another", { name: "Name" }));
    expect(await inA((tx) => saveImportMapping(tx, manager, "Old system", { name: "Full name" }))).toBe(id);
    expect(await inA((tx) => listImportMappings(tx))).toEqual([
      { id: expect.any(String), name: "Another", mapping: { name: "Name" } },
      { id, name: "Old system", mapping: { name: "Full name" } },
    ]);
    const audits = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "importMapping.save"), eq(auditEntry.targetId, id)))
        .orderBy(auditEntry.seq),
    );
    expect(audits.map((a) => a.after)).toEqual([
      { kind: "members", name: "Old system", mapping: { name: "Member", callSign: "Call" } },
      { kind: "members", name: "Old system", mapping: { name: "Full name" } },
    ]);
    expect(await problem(inA((tx) => saveImportMapping(tx, manager, "  ", { name: "Name" })))).toBe("name:required");
    expect(await inB((tx) => listImportMappings(tx))).toEqual([]);
  });
});
