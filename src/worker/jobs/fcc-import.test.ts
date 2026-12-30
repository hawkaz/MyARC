// The fcc.import job (docs/specs/fcc-license-data.md), with the FCC's file served locally.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, fccLicense, withClub } from "@/db";
import { zip } from "../../lib/export/zip.ts";
import { enqueue, scheduleJob } from "../../lib/jobs/index.ts";
import { setSetting } from "../../lib/settings/index.ts";
import { createFccImportHandler, scheduleFccImport } from "./fcc-import.ts";
import { holdFccTable } from "../../db/test-fcc-lock.ts";

vi.mock("../../lib/jobs/index.ts", async (original) => ({ ...(await original<object>()), scheduleJob: vi.fn(async () => {}), enqueue: vi.fn(async () => "job") }));

const fixtures = new URL("../../lib/fcc/fixtures/", import.meta.url);
const body = zip(["HD.dat", "EN.dat", "AM.dat"].map((name) => ({ name, data: readFileSync(new URL(name, fixtures)) })));
const root = mkdtempSync(join(tmpdir(), "myarc-fcc-job-"));
let server: Server;
let clubId: string;
// Other test files load fcc_license too; see src/db/test-fcc-lock.ts.
let releaseFcc: () => Promise<void> = async () => {};
// Another file may hold the table for a while.
beforeAll(async () => {
  releaseFcc = await holdFccTable();
}, 120_000);
beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-length": body.length });
    res.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  clubId = randomUUID();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await setSetting(clubId, "fcc.licenseDataAddress", `http://127.0.0.1:${(server.address() as AddressInfo).port}/l_amat.zip`);
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});

describe("the fcc.import job", () => {
  it("downloads from the setting's address, loads the licenses, logs the counts and removes its folder", async () => {
    const stale = join(root, randomUUID());
    mkdirSync(stale);
    writeFileSync(join(stale, "l_amat.zip.part"), "partial");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const id = randomUUID();
    // Read inside the job's transaction: src/lib/fcc/fcc.test.ts shares the table and may run alongside.
    const loaded = await withClub(clubId, async (tx) => {
      await createFccImportHandler({ workDir: root })({ id, name: "fcc.import", clubId, payload: {}, attempt: 1, tx });
      return tx.select().from(fccLicense);
    });
    expect(log).toHaveBeenCalledWith("FCC license data loaded: 4 licenses from 6 HD, 5 EN and 5 AM lines; 2 lines skipped.");
    log.mockRestore();
    expect(loaded.map((row) => row.callSign).sort()).toEqual(["N0CALA", "N0CALB", "N0CALC", "N0CALL"]);
    expect(existsSync(join(root, id))).toBe(false);
    // The license check is queued for every club, this one among them.
    expect(enqueue).toHaveBeenCalledWith(clubId, "fcc.license-check", {}, expect.anything());
    expect(existsSync(stale)).toBe(false);
  });
});

describe("scheduleFccImport", () => {
  it("schedules fcc.import weekly, Mondays at 04:00 in the club's time zone", async () => {
    await setSetting(clubId, "club.timeZone", "America/Phoenix");
    expect(await scheduleFccImport(clubId)).toBe(true);
    expect(scheduleJob).toHaveBeenCalledWith(clubId, "fcc.import", "0 4 * * 1", {}, "America/Phoenix");
  });
});

afterAll(() => releaseFcc());
