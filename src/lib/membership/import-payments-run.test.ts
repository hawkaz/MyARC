import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, importMapping, memberImport, memberRecord, payment, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { createMemberImport, listImportMappings, listMemberImports, MembershipError, saveImportMapping, setImportMapping } from ".";
import { providers } from "@/lib/payments";
import { IMPORT_PROVIDER, planPaymentImport } from "./import-payments-run.ts";
import { planImport, runImport, startImport } from "./import-run.ts";

// Clubs and their rows stay after the run: audit entries and payments are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const HEADER = "Call,Email,Name,Date,Amount,Fee,For,Ref";
const GOOD = [
  HEADER,
  "n0call,,,1/15/2026,$30.00,1.17,Dues,",
  ",pat@example.org,,2026-02-01,30,,Dues,",
  ",,Sam Sample,2026-03-01,10.10,,Donation,R-9",
  ",,Sam Sample,2026-03-01,10.10,,Donation,R-10",
  "N0CALL,,,1/15/2026,30.00,1.17,Dues,",
].join("\r\n");
const MAPPING = { callSign: "Call", email: "Email", name: "Name", paidOn: "Date", amount: "Amount", fee: "Fee", purpose: "For", reference: "Ref" };
let manager = "";
let managerB = "";
let pat = "";
let sam = "";

async function draft(text: string, clubId = clubA): Promise<string> {
  return withClub(clubId, async (tx) => {
    const id = await createMemberImport(tx, clubId === clubA ? manager : managerB, "payments.csv", Buffer.from(text), "payments");
    await setImportMapping(tx, id, MAPPING);
    return id;
  });
}
async function importFile(text: string) {
  const id = await draft(text);
  await inA((tx) => startImport(tx, manager, id));
  await inA((tx) => runImport(tx, manager, id));
  return (await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!;
}
const imported = () =>
  inA((tx) => tx.select().from(payment).where(eq(payment.provider, IMPORT_PROVIDER)).orderBy(asc(payment.paidAt), asc(payment.providerPaymentId)));

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  [manager, pat, sam] = await inA(async (tx) =>
    (
      await tx
        .insert(person)
        .values([
          { clubId: clubA, name: "Pat Manager", email: "manager@example.org" },
          { clubId: clubA, name: "Pat Example", email: "pat@example.org" },
          { clubId: clubA, name: "Sam Sample" },
        ])
        .returning({ id: person.id })
    ).map((p) => p.id),
  ) as [string, string, string];
  await inA((tx) => tx.insert(memberRecord).values({ clubId: clubA, personId: pat, callSign: "N0CALL" }));
  managerB = await withClub(clubB, async (tx) => (await tx.insert(person).values({ clubId: clubB, name: "Kim Manager" }).returning({ id: person.id }))[0]!.id);
});

describe("payment import kinds", () => {
  it("keeps each kind's fields and saved choices apart", async () => {
    const id = await draft(GOOD);
    const found = (await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!;
    expect(found).toMatchObject({ kind: "payments", mapping: MAPPING });
    await inA((tx) => setImportMapping(tx, id, { ...MAPPING, membershipType: "For" }));
    expect((await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!.mapping).toEqual(MAPPING);
    expect((await inA((tx) => listMemberImports(tx))).find((i) => i.id === id)?.kind).toBe("payments");

    await inA((tx) => saveImportMapping(tx, manager, "Old system", { name: "Name" }));
    await inA((tx) => saveImportMapping(tx, manager, "Old system", { ...MAPPING, household: "Ref" }, "payments"));
    expect((await inA((tx) => listImportMappings(tx))).map((m) => m.mapping)).toEqual([{ name: "Name" }]);
    expect((await inA((tx) => listImportMappings(tx, "payments"))).map((m) => m.mapping)).toEqual([MAPPING]);
    expect(await inA((tx) => tx.select().from(importMapping).where(eq(importMapping.name, "Old system")))).toHaveLength(2);
    expect(await fieldError(inA((tx) => planImport(tx, id)))).toBe("kind:payments");
  });

  it("refuses a kind the database doesn't know", async () => {
    await expect(inA((tx) => tx.insert(memberImport).values({ kind: "refunds" as "payments", fileName: "x.csv", header: [], rows: [], createdBy: manager }))).rejects.toThrow();
    await expect(inA((tx) => tx.insert(importMapping).values({ kind: "refunds" as "payments", name: "x", mapping: {} }))).rejects.toThrow();
  });
});

describe("planning a payment import", () => {
  it("matches payers and totals the file", async () => {
    const plan = await inA(async (tx) => planPaymentImport(tx, await draft(GOOD)));
    expect(plan.problems).toEqual([]);
    expect(plan.rows.map((r) => r.personId)).toEqual([pat, pat, sam, sam, pat]);
    expect(plan.counts).toEqual({ rows: 5, amountCents: 11020, feeCents: 234, netCents: 10786, newPayments: 5, recorded: 0, payers: 2 });
  });

  it("reports payers it can't match, by line", async () => {
    await inA((tx) => tx.insert(person).values([{ clubId: clubA, name: "Lee Twin" }, { clubId: clubA, name: "Lee Twin", email: "pat@example.org" }]));
    const text = [
      HEADER,
      "W1AW,,,2026-01-01,5,,,", // no one has this call sign
      ",pat@example.org,,2026-01-01,5,,,", // two people have this email now
      ",,Lee Twin,2026-01-01,5,,,", // two people have this name
      "K1ABC,manager@example.org,,2026-01-01,5,,,", // matched by email, but no member record call sign to differ
      "W1AW,pat@example.org,,2026-01-01,5,,,",
    ].join("\n");
    const plan = await inA(async (tx) => planPaymentImport(tx, await draft(text)));
    expect(plan.problems).toEqual([
      { row: 2, field: "payer", code: "notFound" },
      { row: 3, field: "email", code: "ambiguous" },
      { row: 4, field: "name", code: "ambiguous" },
      { row: 6, field: "email", code: "ambiguous" },
    ]);
    // Leave the club as the other tests expect: one person with each email and name.
    await inA((tx) => tx.delete(person).where(eq(person.name, "Lee Twin")));
  });

  it("refuses a payer matched by email whose member record has another call sign", async () => {
    const plan = await inA(async (tx) => planPaymentImport(tx, await draft([HEADER, "W1AW,pat@example.org,,2026-01-01,5,,,"].join("\n"))));
    expect(plan.problems).toEqual([{ row: 2, field: "callSign", code: "differs" }]);
  });
});

describe("running a payment import", () => {
  it("stores each payment as imported, in cents, and audits the counts and totals", async () => {
    const done = await importFile(GOOD);
    expect(done).toMatchObject({ status: "done", problems: [], counts: { newPayments: 5, amountCents: 11020, feeCents: 234, netCents: 10786 } });
    const rows = await imported();
    expect(rows.map((p) => [p.payerPersonId, p.grossCents, p.feeCents, p.netCents, p.purposeType, p.currency, p.paidAt.toISOString()])).toEqual([
      [pat, 3000, 117, 2883, "renewal", "USD", "2026-01-15T12:00:00.000Z"],
      [pat, 3000, 117, 2883, "renewal", "USD", "2026-01-15T12:00:00.000Z"],
      [pat, 3000, 0, 3000, "renewal", "USD", "2026-02-01T12:00:00.000Z"],
      [sam, 1010, 0, 1010, "donation", "USD", "2026-03-01T12:00:00.000Z"],
      [sam, 1010, 0, 1010, "donation", "USD", "2026-03-01T12:00:00.000Z"],
    ]);
    expect(rows.reduce((sum, p) => sum + p.grossCents, 0)).toBe(11020);
    expect(rows.map((p) => p.providerPaymentId).filter((k) => k.startsWith("ref:"))).toEqual(["ref:R-10", "ref:R-9"]);
    const [audit] = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "paymentImport.run"), eq(auditEntry.targetId, done.id))));
    expect(audit!.after).toEqual({ status: "done", rows: 5, newPayments: 5, recorded: 0, payers: 2, amountCents: 11020, feeCents: 234, netCents: 10786 });
  });

  it("does nothing when the job is retried after it finished, and refuses a file with no rows", async () => {
    const id = await draft([HEADER, "N0CALL,,,2026-05-01,8,,,"].join("\n"));
    await inA((tx) => startImport(tx, manager, id));
    await inA((tx) => runImport(tx, manager, id));
    await inA((tx) => runImport(tx, manager, id));
    expect((await imported()).filter((p) => p.paidAt.toISOString().startsWith("2026-05-01"))).toHaveLength(1);
    expect(await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "paymentImport.run"), eq(auditEntry.targetId, id))))).toHaveLength(1);
    expect(await fieldError(inA(async (tx) => startImport(tx, manager, await draft(HEADER))))).toBe("rows:empty");
  });

  it("stores nothing new when the same file is uploaded and run again", async () => {
    const before = (await imported()).length;
    const again = await importFile(GOOD);
    expect(again.counts).toMatchObject({ newPayments: 0, recorded: 5 });
    expect(await imported()).toHaveLength(before);
  });

  it("refuses to start with problems, and a job that finds new problems saves only them", async () => {
    const bad = await draft([HEADER, "W1AW,,,2026-01-01,5,,,"].join("\n"));
    expect(await fieldError(inA((tx) => startImport(tx, manager, bad)))).toBe("problems:exist");
    const id = await draft([HEADER, "N0CALL,,,2026-04-01,7,,,"].join("\n"));
    await inA((tx) => startImport(tx, manager, id));
    await inA((tx) => tx.update(memberRecord).set({ callSign: "N0CHG" }).where(eq(memberRecord.personId, pat)));
    await inA((tx) => runImport(tx, manager, id));
    await inA((tx) => tx.update(memberRecord).set({ callSign: "N0CALL" }).where(eq(memberRecord.personId, pat)));
    const [failed] = await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id)));
    expect(failed).toMatchObject({ status: "failed", problems: [{ row: 2, field: "payer", code: "notFound" }] });
    expect((await imported()).some((p) => p.paidAt.toISOString().startsWith("2026-04-01"))).toBe(false);
  });

  it("keeps imports in their club and never offers an imported payment to a processor", async () => {
    const other = await draft(GOOD, clubB);
    expect(await fieldError(withClub(clubB, (tx) => planPaymentImport(tx, other)))).toBe("no error");
    expect(await fieldError(inA((tx) => planPaymentImport(tx, other)))).toBe("id:notFound");
    expect(Object.keys(providers)).not.toContain(IMPORT_PROVIDER);
  });
});
