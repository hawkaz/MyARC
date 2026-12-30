// FCC license import (docs/specs/fcc-license-data.md). Runs against PostgreSQL with a small
// fixture shaped like the FCC's files; nothing here downloads from the FCC. fixtures/zip64.zip
// holds the same three files, written by Info-ZIP with zip -fz (zip64 records).
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { club, fccLicense, withClub } from "@/db";
import { zip } from "../export/zip.ts";
import { importLicenses } from "./import.ts";
import { ZipError } from "./zip.ts";
import { holdFccTable } from "../../db/test-fcc-lock.ts";

const fixtures = new URL("./fixtures/", import.meta.url);
const files = ["HD.dat", "EN.dat", "AM.dat"].map((name) => ({ name, data: readFileSync(new URL(name, fixtures)) }));
const root = mkdtempSync(join(tmpdir(), "myarc-fcc-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function writeZip(name: string, entries = files): string {
  const path = join(root, name);
  writeFileSync(path, zip(entries));
  return path;
}

/** A zip whose first entry's CRC-32 (in its local header and the central directory) is wrong. */
function badCrcZip(): string {
  const path = writeZip("bad-crc.zip");
  const bytes = readFileSync(path);
  bytes.writeUInt32LE((bytes.readUInt32LE(14) ^ 1) >>> 0, 14);
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bytes.writeUInt32LE((bytes.readUInt32LE(central + 16) ^ 1) >>> 0, central + 16);
  writeFileSync(path, bytes);
  return path;
}

let clubId: string;
// Other test files load fcc_license too; see src/db/test-fcc-lock.ts.
let releaseFcc: () => Promise<void> = async () => {};
// Another file may hold the table for a while.
beforeAll(async () => {
  releaseFcc = await holdFccTable();
}, 120_000);
beforeAll(async () => {
  clubId = randomUUID();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
});

const licenses = () => withClub(clubId, (tx) => tx.select().from(fccLicense).orderBy(fccLicense.callSign));

describe("importLicenses", () => {
  beforeEach(() =>
    withClub(clubId, async (tx) => {
      await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
      await tx.execute(sql`delete from fcc_license`);
    }),
  );

  it("loads call sign, name, class, status and dates, keeping the active license of a call sign", async () => {
    const counts = await withClub(clubId, (tx) => importLicenses(tx, writeZip("import.zip")));
    // N0CALB keeps its active license over a newer cancelled one; N0CALA keeps its newest grant; the short HD line is skipped.
    expect(counts).toEqual({ lines: { HD: 6, EN: 5, AM: 5 }, skipped: 2, licenses: 4 });
    const rows = await licenses();
    expect(rows.map((row) => ({ ...row, updatedAt: undefined }))).toEqual([
      { callSign: "N0CALA", name: "Ham", licenseClass: "T", status: "E", grantedOn: "2014-03-01", expiresOn: "2024-03-01", cancelledOn: null, updatedAt: undefined },
      { callSign: "N0CALB", name: "Pat Tester Jr", licenseClass: "G", status: "A", grantedOn: "2022-06-10", expiresOn: "2032-06-10", cancelledOn: null, updatedAt: undefined },
      { callSign: "N0CALC", name: "SAMPLE RADIO CLUB", licenseClass: null, status: "A", grantedOn: "2025-07-04", expiresOn: "2035-07-04", cancelledOn: null, updatedAt: undefined },
      { callSign: "N0CALL", name: "Sample A Person", licenseClass: "E", status: "A", grantedOn: "2020-01-15", expiresOn: "2030-01-15", cancelledOn: null, updatedAt: undefined },
    ]);
  });

  it("leaves the previous data in place when a file is missing", async () => {
    await withClub(clubId, (tx) => importLicenses(tx, writeZip("first.zip")));
    const missing = writeZip("missing.zip", files.slice(0, 2));
    await expect(withClub(clubId, (tx) => importLicenses(tx, missing))).rejects.toThrow(/AM\.dat/);
    expect(await licenses()).toHaveLength(4);
  });

  it("loads the same licenses from a zip64 file", async () => {
    const counts = await withClub(clubId, (tx) => importLicenses(tx, new URL("zip64.zip", fixtures).pathname));
    expect(counts.licenses).toBe(4);
  });

  it("leaves the previous data in place when a file fails its check", async () => {
    await withClub(clubId, (tx) => importLicenses(tx, writeZip("first.zip")));
    await expect(withClub(clubId, (tx) => importLicenses(tx, badCrcZip()))).rejects.toThrow(ZipError);
    expect(await licenses()).toHaveLength(4);
  });

  it("reads the files as UTF-8, as the FCC writes them", async () => {
    // Made-up lines in the real file's layout (59 HD fields, 30 EN, 18 AM), with an accented name.
    const line = (type: string, set: Record<number, string>, count: number) =>
      Array.from({ length: count }, (_, i) => (i === 0 ? type : (set[i + 1] ?? ""))).join("|") + "\r\n";
    const utf8 = writeZip("utf8.zip", [
      { name: "HD.dat", data: Buffer.from(line("HD", { 2: "2001", 5: "N0CALD", 6: "A", 8: "02/01/2024", 9: "02/01/2034" }, 59), "utf8") },
      { name: "EN.dat", data: Buffer.from(line("EN", { 2: "2001", 5: "N0CALD", 6: "L", 8: "Sampleé, Renée", 9: "Renée", 11: "Sampleñez" }, 30), "utf8") },
      { name: "AM.dat", data: Buffer.from(line("AM", { 2: "2001", 5: "N0CALD", 6: "G" }, 18), "utf8") },
    ]);
    expect(await withClub(clubId, (tx) => importLicenses(tx, utf8))).toEqual({ lines: { HD: 1, EN: 1, AM: 1 }, skipped: 0, licenses: 1 });
    const [row] = await licenses();
    expect(row).toMatchObject({ callSign: "N0CALD", name: "Renée Sampleñez", licenseClass: "G", status: "A", grantedOn: "2024-02-01" });
  });

  it("refuses a file with no licenses", async () => {
    const empty = writeZip("empty.zip", [{ name: "HD.dat", data: Buffer.from("") }, files[1]!, files[2]!]);
    await expect(withClub(clubId, (tx) => importLicenses(tx, empty))).rejects.toThrow(/no licenses/);
  });

  it("can be written only by the import", async () => {
    const row = { callSign: "N0CALL", name: "Sample Person", status: "A" };
    await expect(withClub(clubId, (tx) => tx.insert(fccLicense).values(row))).rejects.toThrow();
  });

  it("leaves the previous data in place when the new file holds fewer than half the licenses", async () => {
    await withClub(clubId, (tx) => importLicenses(tx, writeZip("first.zip")));
    const hd = { name: "HD.dat", data: Buffer.from("HD|1001|||N0CALL|A|HA|01/15/2020|01/15/2030||||\n") };
    const small = writeZip("small.zip", [hd, files[1]!, files[2]!]);
    await expect(withClub(clubId, (tx) => importLicenses(tx, small))).rejects.toThrow(/fewer than half/);
    expect(await licenses()).toHaveLength(4);
  });
});

afterAll(() => releaseFcc());
