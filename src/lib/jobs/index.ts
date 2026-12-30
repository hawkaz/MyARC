// The job queue (P0-12, ADR 0015). The only code that reaches pg-boss: every job belongs to a
// club, its handler runs inside withClub, and a failed job keeps its error so it can be retried.
import { PgBoss, type JobWithMetadata } from "pg-boss";
import { withClub, type ClubTransaction } from "../../db/index.ts";
import { jobQueueConnection } from "../../db/job-queue.ts";

export type JobState = "created" | "retry" | "active" | "completed" | "cancelled" | "failed";

export interface JobContext<P> {
  id: string;
  name: string;
  clubId: string;
  payload: P;
  /** 1 on the first try, 2 on the first retry, and so on. */
  attempt: number;
  tx: ClubTransaction;
}

export type JobHandler<P> = (job: JobContext<P>) => Promise<void>;

export interface RetryPolicy {
  /** Retries after the first try before the job is kept as failed. */
  limit?: number;
  delaySeconds?: number;
  /** Double the delay after each failed try. */
  backoff?: boolean;
  maxDelaySeconds?: number;
  /** How long one try may run before it counts as failed and is retried. 15 minutes by default. */
  expireSeconds?: number;
}

export interface JobSummary {
  id: string;
  name: string;
  state: JobState;
  attempts: number;
  createdAt: Date;
  finishedAt: Date | null;
  /** The last error message of a failed job. */
  error: string | null;
}

interface StoredData {
  clubId: string;
  payload: unknown;
}

const SCHEMA = "pgboss";
const KEEP_FINISHED_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_RETRY: Required<RetryPolicy> = { limit: 3, delaySeconds: 30, backoff: true, maxDelaySeconds: 60 * 60, expireSeconds: 15 * 60 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const PER_QUEUE_LIMIT = 100;

let boss: Promise<PgBoss> | undefined;
let pollingIntervalSeconds = 2;
let runsMaintenance = false;
const knownQueues = new Set<string>();
// Per-club schedule names whose schedule without a key (from before #219) is already removed.
const unkeyedRemoved = new Set<string>();

/**
 * Starts the queue. The worker passes `worker: true` so this instance also runs pg-boss
 * maintenance; elsewhere the queue starts by itself on first use, without maintenance.
 */
export function startJobs(options: { worker?: boolean; pollingIntervalSeconds?: number } = {}): Promise<void> {
  const worker = options.worker ?? false;
  if (boss) {
    if (worker && !runsMaintenance) throw new Error("The job queue already started without maintenance; call startJobs({ worker: true }) first");
    return boss.then(() => undefined);
  }
  if (options.pollingIntervalSeconds) pollingIntervalSeconds = options.pollingIntervalSeconds;
  runsMaintenance = worker;
  const instance = new PgBoss({ ...jobQueueConnection(), schema: SCHEMA, supervise: worker, schedule: worker });
  instance.on("error", (error) => console.error("Job queue error:", error));
  boss = instance.start().catch((error: unknown) => {
    boss = undefined;
    throw error;
  });
  return boss.then(() => undefined);
}

/** Stops the queue, waiting for running jobs to finish. */
export async function stopJobs(): Promise<void> {
  const running = boss;
  boss = undefined;
  knownQueues.clear();
  await (await running)?.stop({ graceful: true });
}

async function queue(): Promise<PgBoss> {
  await startJobs();
  return boss!;
}

function queueOptions(retry: RetryPolicy) {
  const policy = { ...DEFAULT_RETRY, ...retry };
  return {
    retryLimit: policy.limit,
    retryDelay: policy.delaySeconds,
    retryBackoff: policy.backoff,
    // pg-boss allows a maximum delay only with backoff; null clears one set earlier.
    retryDelayMax: policy.backoff ? policy.maxDelaySeconds : null,
    expireInSeconds: policy.expireSeconds,
    deleteAfterSeconds: KEEP_FINISHED_SECONDS,
  };
}

/** Creates the queue if it is missing; `update` also applies `retry` to an existing one. */
async function ensureQueue(b: PgBoss, name: string, retry?: RetryPolicy, update = true): Promise<void> {
  if (!NAME.test(name)) throw new TypeError(`A job name is lowercase letters, digits, dots, dashes or underscores: ${name}`);
  const updates = Boolean(retry) && update;
  if (!updates && knownQueues.has(name)) return;
  const exists = (await b.getQueue(name)) !== null;
  if (!exists) {
    const { retryDelayMax, ...options } = queueOptions(retry ?? {});
    await b.createQueue(name, retryDelayMax === null ? options : { ...options, retryDelayMax });
  } else if (updates) await b.updateQueue(name, queueOptions(retry!));
  knownQueues.add(name);
}

function checkClubId(clubId: string): void {
  if (!UUID.test(clubId)) throw new TypeError("A job needs a club ID that is a UUID");
}

/**
 * Adds a job for a club and returns its ID. The handler registered for `name` runs it.
 * `retry` is the policy for the queue if this call creates it, so jobs sent before the worker
 * registers its handler retry as that handler will; it never changes an existing queue.
 */
export async function enqueue(clubId: string, name: string, payload: object, options: { retry?: RetryPolicy } = {}): Promise<string> {
  checkClubId(clubId);
  const b = await queue();
  await ensureQueue(b, name, options.retry, false);
  const data: StoredData = { clubId, payload };
  const id = await b.send(name, data);
  if (!id) throw new Error(`The job queue did not accept a ${name} job`);
  return id;
}

/**
 * Adds a job for the club every time `cron` comes due in `timeZone`. A name has one schedule:
 * calling this again replaces it.
 */
export async function scheduleJob(clubId: string, name: string, cron: string, payload: object, timeZone = "UTC"): Promise<void> {
  checkClubId(clubId);
  const b = await queue();
  await ensureQueue(b, name);
  const data: StoredData = { clubId, payload };
  await b.schedule(name, cron, data, { tz: timeZone });
}

/**
 * Adds a job for the club every time `cron` comes due in `timeZone`, for a job every club runs
 * on its own schedule. Each club has its own schedule under `name`, kept apart by the club ID;
 * calling this again for the same club replaces only that club's schedule.
 */
export async function scheduleClubJob(clubId: string, name: string, cron: string, payload: object, timeZone = "UTC"): Promise<void> {
  checkClubId(clubId);
  const b = await queue();
  await ensureQueue(b, name);
  if (!unkeyedRemoved.has(name)) {
    // Before #219 these schedules had no key, so the last club scheduled replaced every other.
    await b.unschedule(name);
    unkeyedRemoved.add(name);
  }
  const data: StoredData = { clubId, payload };
  await b.schedule(name, cron, data, { tz: timeZone, key: clubId });
}

/** Runs `handler` for every job named `name`, inside withClub, retrying as `retry` says. */
export async function registerHandler<P = unknown>(name: string, handler: JobHandler<P>, retry: RetryPolicy = {}): Promise<void> {
  const b = await queue();
  await ensureQueue(b, name, retry);
  await b.work<StoredData>(name, { batchSize: 1, pollingIntervalSeconds }, async (jobs) => {
    for (const job of jobs) {
      const { clubId, payload } = job.data;
      await withClub(clubId, (tx) =>
        handler({ id: job.id, name, clubId, payload: payload as P, attempt: job.retryCount + 1, tx }),
      );
    }
  });
}

function errorMessage(output: unknown): string | null {
  if (output && typeof output === "object" && "message" in output && typeof output.message === "string") {
    return output.message;
  }
  return null;
}

/** The club's jobs, newest first, for the status page. */
export async function listJobs(clubId: string, options: { state?: JobState; limit?: number } = {}): Promise<JobSummary[]> {
  checkClubId(clubId);
  const b = await queue();
  const where = { data: { clubId }, ...(options.state ? { state: options.state } : {}) };
  const queues = await b.getQueues();
  const found = await Promise.all(
    queues.map((q) => b.findJobs<StoredData>(q.name, { where, orderBy: { createdOn: "desc" }, limit: PER_QUEUE_LIMIT })),
  );
  return found
    .flat()
    .sort((a, b2) => b2.createdOn.getTime() - a.createdOn.getTime())
    .slice(0, options.limit ?? PER_QUEUE_LIMIT)
    .map(summary);
}

function summary(job: JobWithMetadata<StoredData>): JobSummary {
  return {
    id: job.id,
    name: job.name,
    state: job.state,
    attempts: job.state === "created" ? 0 : job.retryCount + 1,
    createdAt: job.createdOn,
    finishedAt: job.completedOn,
    error: job.state === "failed" ? errorMessage(job.output) : null,
  };
}

/** The club's newest job of one name whose payload holds `payload`, such as a person's own job, with its whole payload. */
export async function findJob(clubId: string, name: string, payload: object): Promise<(JobSummary & { payload: unknown }) | undefined> {
  checkClubId(clubId);
  const b = await queue();
  if (!(await b.getQueues()).some((q) => q.name === name)) return undefined;
  const [job] = await b.findJobs<StoredData>(name, { where: { data: { clubId, payload } }, orderBy: { createdOn: "desc" }, limit: 1 });
  return job && { ...summary(job), payload: job.data.payload };
}

/** Puts a failed job of the club back in the queue. False if there is no such failed job. */
export async function retryJob(clubId: string, name: string, jobId: string): Promise<boolean> {
  checkClubId(clubId);
  if (!UUID.test(jobId) || !NAME.test(name)) return false;
  const b = await queue();
  if ((await b.getQueue(name)) === null) return false;
  const [job] = await b.findJobs(name, { where: { id: jobId, data: { clubId }, state: "failed" } });
  if (!job) return false;
  const result = await b.retry(name, jobId);
  return result.affected === 1;
}
