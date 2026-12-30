// Schedules that every club has its own of (docs/specs/approvals.md, #219). The worker starts
// them in the background, so start-up doesn't wait on one schedule write per club, and looks for
// new clubs each minute, which also covers a worker started before the install.
import { listClubIds } from "../db/operator.ts";
import { scheduleApproverEmails } from "../lib/membership/notify.ts";
import { schedulePaymentNotices, schedulePaymentSummaries } from "../lib/payments/notify.ts";
import { scheduleRenewals } from "./jobs/renewals.ts";
import { scheduleYouthConsent } from "./jobs/youth-consent.ts";

export interface ClubSchedule {
  /** What the worker prints, as in "Approver emails scheduled for 1 club." */
  label: string;
  /** Schedules the job for one club; calling it again for the same club changes nothing. */
  schedule: (clubId: string) => Promise<void>;
}

/** Add a club's own schedule here; the worker starts it for every club. */
export const clubSchedules: ClubSchedule[] = [
  { label: "Approver emails", schedule: scheduleApproverEmails },
  { label: "Renewals", schedule: scheduleRenewals },
  { label: "Parental consent clean-ups", schedule: scheduleYouthConsent },
  { label: "Payment emails", schedule: schedulePaymentNotices },
  { label: "Payment summaries", schedule: schedulePaymentSummaries },
];

export interface ClubScheduler {
  /** Settles when the clubs found by the latest look are scheduled (or have failed). */
  idle(): Promise<void>;
  stop(): void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const clubs = (n: number) => `${n} club${n === 1 ? "" : "s"}`;

/**
 * Schedules each of `schedules` for every club, without waiting: returns at once. Looks for clubs
 * now and every `intervalMs`; a club is tried again on the next look until all its schedules are
 * written.
 */
export function startClubSchedules(
  schedules: ClubSchedule[] = clubSchedules,
  options: { intervalMs?: number; listClubs?: () => Promise<string[]>; log?: (line: string) => void; error?: (line: string) => void } = {},
): ClubScheduler {
  const { intervalMs = 60_000, listClubs = listClubIds, log = console.log, error = console.error } = options;
  const done = schedules.map(() => new Set<string>());
  let announcedNoClub = false;
  let stopped = false;
  let running: Promise<void> | undefined;

  async function look(): Promise<void> {
    let clubIds: string[];
    try {
      clubIds = await listClubs();
    } catch (e) {
      error(`Club schedules are not started: ${message(e)}`);
      return;
    }
    if (clubIds.length === 0) {
      if (!announcedNoClub) for (const { label } of schedules) log(`${label} are scheduled once the install has a club.`);
      announcedNoClub = true;
      return;
    }
    for (const [i, { label, schedule }] of schedules.entries()) {
      let added = 0;
      let failed = 0;
      let firstError = "";
      for (const clubId of clubIds) {
        if (stopped) return;
        if (done[i]!.has(clubId)) continue;
        try {
          await schedule(clubId);
          done[i]!.add(clubId);
          added++;
        } catch (e) {
          if (stopped) return; // The queue stopping under a write is not a failure to report.
          if (failed++ === 0) firstError = message(e);
        }
      }
      if (added > 0) log(`${label} scheduled for ${clubs(added)}.`);
      // One line per look, not one per club; the next look tries them again.
      if (failed > 0) error(`${label} are not scheduled for ${clubs(failed)}: ${firstError}`);
    }
  }

  // One look at a time: a look still busy with many clubs skips the next tick.
  const next = () => {
    running ??= look().finally(() => (running = undefined));
  };
  next();
  const timer = setInterval(next, intervalMs);
  timer.unref();
  return {
    idle: () => running ?? Promise.resolve(),
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
