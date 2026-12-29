// The membership dashboard's numbers and who sees each tile (P1-22, P1-14, docs/specs/membership-dashboard.md).
// Every function runs inside the caller's withClub transaction; queries filter on the club too.
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "@/db";
import { isModuleOn } from "@/lib/modules/state";
import { can } from "@/lib/permissions";
import { currentHolders, type CurrentHolder } from "@/lib/positions";
import { readSetting, SettingValueError, writeSetting } from "@/lib/settings";
import { DASHBOARD_TILES, type DashboardLevel, type DashboardTile } from "@/lib/settings/club-values";
import { currentClub, fail } from "./households.ts";
import { currentMembers, rosterCounts } from "./members.ts";
import { arrlShare } from "./record.ts";

export type DashboardTiles = Record<DashboardTile, DashboardLevel>;
export type MembershipPeriod = { start: string; end: string };
export type MembershipMovement = { period: MembershipPeriod; new: number; renewed: number; lapsed: number };
export type MonthCount = { month: string; members: number };
/** One tile a viewer may see, with its data. */
export type DashboardTileData =
  | { tile: "members"; members: number }
  | ({ tile: "movement" } & MembershipMovement)
  | { tile: "history"; history: MonthCount[] }
  | { tile: "officers"; officers: CurrentHolder[] }
  | { tile: "arrl"; voting: number; arrl: number; share: number | null };
export type Dashboard = { level: DashboardLevel | null; tiles: DashboardTileData[] };

// A counted term was a real membership: pending and cancelled ones never count.
const COUNTED = sql.raw(`('active', 'grace', 'lapsed')`);

export async function getDashboardTiles(tx: ClubTransaction): Promise<DashboardTiles> {
  return readSetting(tx, await currentClub(tx), "dashboard.tiles");
}

/** Saves who sees each tile; audited as setting.update. */
export async function setDashboardTiles(tx: ClubTransaction, actor: string, tiles: DashboardTiles): Promise<void> {
  try {
    await writeSetting(tx, await currentClub(tx), "dashboard.tiles", tiles, actor);
  } catch (error) {
    if (error instanceof SettingValueError) fail("tiles", "invalid", "Each dashboard tile needs members or board");
    throw error;
  }
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** The membership year holding today (YYYY-MM-DD): from the first of the fiscalYearStart month (1–12), for a year. */
export function membershipPeriod(fiscalYearStart: number, today: string): MembershipPeriod {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const startYear = month >= fiscalYearStart ? year : year - 1;
  return {
    start: isoDate(new Date(Date.UTC(startYear, fiscalYearStart - 1, 1))),
    end: isoDate(new Date(Date.UTC(startYear + 1, fiscalYearStart - 1, 0))),
  };
}

/** New, renewed and lapsed people in the membership year holding today, as the spec's model counts them. */
export async function membershipMovement(tx: ClubTransaction, today: string): Promise<MembershipMovement> {
  const clubId = await currentClub(tx);
  const period = membershipPeriod(await readSetting(tx, clubId, "club.fiscalYearStart"), today);
  const inPeriod = (column: string) => sql`${sql.raw(column)} between ${period.start}::date and ${period.end}::date`;
  const { rows } = await tx.execute<{ new: number; renewed: number; lapsed: number }>(sql`
    with counted as (
      select person_id, start_date, end_date, status,
        min(start_date) over (partition by person_id) as first_start
      from membership_term where club_id = ${clubId} and status in ${COUNTED})
    select
      (select count(distinct person_id)::int from counted where ${inPeriod("first_start")}) as new,
      (select count(distinct person_id)::int from counted where ${inPeriod("start_date")} and first_start < start_date) as renewed,
      (select count(distinct c.person_id)::int from counted c
        where c.status = 'lapsed' and ${inPeriod("c.end_date")}
        and not exists (select 1 from (${currentMembers(clubId)}) m where m.person_id = c.person_id)) as lapsed`);
  return { period, ...rows[0]! };
}

/** The last 12 months, oldest first, with the people whose counted term covers each month's last day (today for this month). */
export async function membershipHistory(tx: ClubTransaction, today: string): Promise<MonthCount[]> {
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<MonthCount>(sql`
    with months as (
      select m::date as first, least((m + interval '1 month - 1 day')::date, ${today}::date) as at
      from generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month') m)
    select to_char(months.first, 'YYYY-MM') as month,
      (select count(distinct t.person_id)::int from membership_term t
        where t.club_id = ${clubId} and t.status in ${COUNTED}
        and t.start_date <= months.at and (t.end_date is null or t.end_date >= months.at)) as members
    from months order by months.first`);
  return rows;
}

/** Reads each tile's data; dashboardFor calls only the readers of tiles the viewer may see. */
export const tileReaders: Record<DashboardTile, (tx: ClubTransaction, today: string) => Promise<DashboardTileData>> = {
  members: async (tx) => ({ tile: "members", members: (await rosterCounts(tx)).members }),
  movement: async (tx, today) => ({ tile: "movement", ...(await membershipMovement(tx, today)) }),
  history: async (tx, today) => ({ tile: "history", history: await membershipHistory(tx, today) }),
  officers: async (tx) => ({ tile: "officers", officers: await currentHolders(tx) }),
  arrl: async (tx) => ({ tile: "arrl", ...(await arrlShare(tx)) }),
};

/** board with membership.view, members with a current term, otherwise null; null for everyone with the membership module off. */
export async function dashboardViewerLevel(tx: ClubTransaction, personId: string): Promise<DashboardLevel | null> {
  if (!(await isModuleOn(tx, "membership"))) return null;
  if (await can(tx, personId, "membership.view")) return "board";
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute(sql`select 1 from (${currentMembers(clubId)}) m where m.person_id = ${personId}`);
  return rows.length ? "members" : null;
}

/** The tiles this viewer may see, in tile order, each with its data; a tile the viewer may not see is never read. */
export async function dashboardFor(tx: ClubTransaction, personId: string, today: string): Promise<Dashboard> {
  const level = await dashboardViewerLevel(tx, personId);
  if (!level) return { level, tiles: [] };
  const visibility = await getDashboardTiles(tx);
  const shown = DASHBOARD_TILES.filter((tile) => level === "board" || visibility[tile] === "members");
  const tiles: DashboardTileData[] = [];
  // One at a time: a transaction runs one query at a time.
  for (const tile of shown) tiles.push(await tileReaders[tile](tx, today));
  return { level, tiles };
}
