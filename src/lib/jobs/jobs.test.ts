import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { ESLint } from "eslint";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobQueueConnection } from "../../db/job-queue.ts";
import * as api from "./index.ts";
import { enqueue, findJob, listJobs, registerHandler, retryJob, startJobs, stopJobs, type JobSummary } from "./index.ts";

// Queue names are unique to this run, so jobs left by an earlier run never interfere.
const run = randomUUID().slice(0, 8);
const clubA = randomUUID();
const clubB = randomUUID();

async function waitFor(clubId: string, id: string, state: JobSummary["state"]): Promise<JobSummary> {
  for (let i = 0; i < 100; i++) {
    const job = (await listJobs(clubId)).find((j) => j.id === id);
    if (job?.state === state) return job;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Job ${id} did not reach ${state}`);
}

const eslint = new ESLint();
// Loading the lint configuration takes seconds under a full parallel run; pay it here, not inside a timed test.
beforeAll(() => eslint.lintText("", { filePath: "src/app/warm-up.ts" }), 60_000);

// A second pg-boss instance, used only to read what the queue stored.
const inspector = new PgBoss({ ...jobQueueConnection(), schema: "pgboss", supervise: false, schedule: false, registerInstance: false });

beforeAll(async () => {
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
  await inspector.start();
});

afterAll(async () => {
  await inspector.stop({ graceful: false });
  await stopJobs();
});

describe("job queue boundary", () => {
  it("exports the queue interface and nothing from pg-boss", () => {
    expect(Object.keys(api).sort()).toEqual(["enqueue", "findJob", "listJobs", "registerHandler", "retryJob", "scheduleClubJob", "scheduleJob", "startJobs", "stopJobs"]);
  });

  it.each([
    ['import { PgBoss } from "pg-boss";', "src/app/example.ts", 1],
    ['import { jobQueueConnection } from "@/db/job-queue";', "src/app/example.ts", 1],
    ['import { PgBoss } from "pg-boss";', "src/lib/jobs/example.ts", 0],
    ['import { jobQueueConnection } from "../../db/job-queue.ts";', "src/lib/jobs/example.ts", 0],
    ['import pg from "pg";', "src/lib/jobs/example.ts", 1],
    ['import { PgBoss } from "pg-boss";', "src/db/example.ts", 1],
    ['import { emptyDatabase } from "@/db/backup";', "src/app/example.ts", 1],
    ['import { emptyDatabase } from "../db/backup.ts";', "src/worker/example.ts", 0],
    ['import pg from "pg";', "src/worker/example.ts", 1],
  ])("lint on `%s` in %s reports %i error", async (code, filePath, errors) => {
    const [result] = await eslint.lintText(code, { filePath });
    expect(result!.messages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(errors);
  });
});

describe("findJob", () => {
  it("finds the club's newest job of a name whose payload holds the given values, and nothing in an unknown queue", async () => {
    const name = `test.${run}.find`;
    const [x, y] = [randomUUID(), randomUUID()];
    const first = await enqueue(clubA, name, { personId: x, filter: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const newest = await enqueue(clubA, name, { personId: x, filter: { status: "active" } });
    await enqueue(clubA, name, { personId: y });
    await enqueue(clubB, name, { personId: x });
    expect((await findJob(clubA, name, { personId: x }))?.id).toBe(newest);
    expect(first).not.toBe(newest);
    expect(await findJob(clubB, name, { personId: y })).toBeUndefined();
    expect(await findJob(clubA, `test.${run}.none`, { personId: x })).toBeUndefined();
  });
});

describe("enqueue", () => {
  it("rejects a club ID that is not a UUID and a name with other characters", async () => {
    await expect(enqueue("club-a", `test.${run}.ok`, {})).rejects.toThrow(TypeError);
    await expect(enqueue(clubA, "Bad Name!", {})).rejects.toThrow(TypeError);
  });

  it("stores the club ID with the payload, and creates the queue with the default retry policy", async () => {
    const name = `test.${run}.stored`;
    const id = await enqueue(clubA, name, { callsign: "N0CALL" });
    const [job] = await inspector.findJobs(name, { id });
    expect(job?.data).toEqual({ clubId: clubA, payload: { callsign: "N0CALL" } });
    expect(await inspector.getQueue(name)).toMatchObject({
      retryLimit: 3,
      retryDelay: 30,
      retryBackoff: true,
      retryDelayMax: 3600,
      expireInSeconds: 15 * 60,
      deleteAfterSeconds: 30 * 24 * 60 * 60,
    });
  });

  it("creates a missing queue with the retry policy passed in, and leaves an existing queue's policy alone", async () => {
    const name = `test.${run}.created`;
    await enqueue(clubA, name, {}, { retry: { limit: 5, delaySeconds: 60, expireSeconds: 4 * 60 * 60 } });
    expect(await inspector.getQueue(name)).toMatchObject({ retryLimit: 5, retryDelay: 60, expireInSeconds: 4 * 60 * 60 });
    await enqueue(clubA, name, {}, { retry: { limit: 9 } });
    expect(await inspector.getQueue(name)).toMatchObject({ retryLimit: 5 });
  });
});

describe("scheduleJob", () => {
  it("stores one schedule per job name with the club ID, payload and time zone, replacing the earlier one", async () => {
    const name = `test.${run}.scheduled`;
    await api.scheduleJob(clubA, name, "0 3 * * *", { kind: "nightly" }, "America/Phoenix");
    await api.scheduleJob(clubA, name, "30 2 * * *", { kind: "nightly" }, "America/Phoenix");
    const schedules = await inspector.getSchedules(name);
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({ cron: "30 2 * * *", timezone: "America/Phoenix", data: { clubId: clubA, payload: { kind: "nightly" } } });
    await expect(api.scheduleJob("not-a-uuid", name, "0 3 * * *", {})).rejects.toThrow(TypeError);
    await inspector.unschedule(name);
  });
});

describe("scheduleClubJob", () => {
  it("keeps one schedule per club under a job name, replaces only that club's, and removes a schedule without a club", async () => {
    const name = `test.${run}.per-club`;
    await inspector.createQueue(name);
    await inspector.schedule(name, "0 4 * * *", { clubId: clubB, payload: {} });
    await api.scheduleClubJob(clubA, name, "0 3 * * *", { kind: "nightly" }, "America/Phoenix");
    await api.scheduleClubJob(clubB, name, "0 3 * * *", {});
    await api.scheduleClubJob(clubA, name, "30 2 * * *", { kind: "nightly" }, "America/Phoenix");
    const schedules = (await inspector.getSchedules(name)).sort((a, b) => a.key.localeCompare(b.key));
    expect(schedules.map((s) => s.key)).toEqual([clubA, clubB].sort());
    expect(schedules.find((s) => s.key === clubA)).toMatchObject({ cron: "30 2 * * *", timezone: "America/Phoenix", data: { clubId: clubA, payload: { kind: "nightly" } } });
    expect(schedules.find((s) => s.key === clubB)).toMatchObject({ cron: "0 3 * * *", data: { clubId: clubB, payload: {} } });
    await expect(api.scheduleClubJob("not-a-uuid", name, "0 3 * * *", {})).rejects.toThrow(TypeError);
    for (const s of schedules) await inspector.unschedule(name, s.key);
  });
});

describe("registerHandler", () => {
  it("stores its retry policy on the queue for that job name", async () => {
    const name = `test.${run}.policy`;
    await enqueue(clubA, name, {});
    await registerHandler(name, async () => {}, { limit: 7, delaySeconds: 5, backoff: true, maxDelaySeconds: 120 });
    expect(await inspector.getQueue(name)).toMatchObject({ retryLimit: 7, retryDelay: 5, retryBackoff: true, retryDelayMax: 120 });
  });
});

describe("a job end to end", () => {
  it("runs the handler once inside withClub and completes the job", async () => {
    const name = `test.${run}.echo`;
    const seen: { clubId: string; payload: unknown; setting: string | undefined; attempt: number }[] = [];
    await registerHandler<{ callsign: string }>(name, async ({ clubId, payload, tx, attempt }) => {
      const { rows } = await tx.execute<{ club: string }>(sql`select current_setting('app.club_id', true) as club`);
      seen.push({ clubId, payload, setting: rows[0]?.club, attempt });
    });
    const id = await enqueue(clubA, name, { callsign: "N0CALL" });
    const job = await waitFor(clubA, id, "completed");
    expect(seen).toEqual([{ clubId: clubA, payload: { callsign: "N0CALL" }, setting: clubA, attempt: 1 }]);
    expect(job).toMatchObject({ name, attempts: 1, error: null });
    expect(job.finishedAt).toBeInstanceOf(Date);
  });
});

describe("retries", () => {
  it("retries as configured, then keeps the job as failed with its error, and retryJob runs it again", async () => {
    const name = `test.${run}.flaky`;
    let calls = 0;
    let succeed = false;
    await registerHandler(
      name,
      async () => {
        calls++;
        if (!succeed) throw new Error(`Sample failure ${calls}`);
      },
      { limit: 1, delaySeconds: 1, backoff: false },
    );
    const id = await enqueue(clubA, name, {});
    const failed = await waitFor(clubA, id, "failed");
    expect(calls).toBe(2);
    expect(failed).toMatchObject({ attempts: 2, error: "Sample failure 2" });
    expect(failed.finishedAt).toBeInstanceOf(Date);

    expect(await retryJob(clubB, name, id)).toBe(false);
    expect((await listJobs(clubA)).find((j) => j.id === id)?.state).toBe("failed");

    succeed = true;
    expect(await retryJob(clubA, name, id)).toBe(true);
    await waitFor(clubA, id, "completed");
    expect(await retryJob(clubA, name, id)).toBe(false);
  });
});

describe("listJobs", () => {
  it("returns only the club's jobs, newest first, filtered by state", async () => {
    const name = `test.${run}.idle`;
    const first = await enqueue(clubB, name, { n: 1 });
    const second = await enqueue(clubB, name, { n: 2 });
    const other = await enqueue(clubA, name, { n: 3 });
    const ids = (await listJobs(clubB, { state: "created" })).map((j) => j.id);
    expect(ids).toContain(first);
    expect(ids).toContain(second);
    expect(ids.indexOf(second)).toBeLessThan(ids.indexOf(first));
    expect(ids).not.toContain(other);
    expect(await listJobs(clubB, { state: "failed", limit: 5 })).not.toContainEqual(expect.objectContaining({ id: first }));
    expect(await listJobs(clubB, { limit: 1 })).toHaveLength(1);
  });
});
