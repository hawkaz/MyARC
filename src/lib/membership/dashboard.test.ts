import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { auditEntry, club, membershipTerm, person, role, roleGrant, rolePermission, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { setModuleEnabled } from "@/lib/modules/state";
import type { Permission } from "@/lib/permissions";
import { createPosition, movePosition } from "@/lib/positions";
import { writeSetting } from "@/lib/settings";
import { DASHBOARD_TILES, type DashboardLevel } from "@/lib/settings/club-values";
import { tileReaders } from "./dashboard.ts";
import {
  createMembershipType,
  dashboardFor,
  dashboardViewerLevel,
  getDashboardTiles,
  MembershipError,
  membershipHistory,
  membershipMovement,
  membershipPeriod,
  setDashboardTiles,
  updateMemberRecord,
  type DashboardTiles,
  type TermStatus,
} from ".";

const actor = "system";
const today = "2026-12-29";
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );

/** A new club with a voting type, its fiscal year starting in July. */
async function newClub() {
  const clubId = randomUUID();
  const inC = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubId, fn);
  await inC((tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
  await inC((tx) => writeSetting(tx, clubId, "club.fiscalYearStart", 7, actor));
  const typeId = await inC((tx) =>
    createMembershipType(tx, actor, {
      name: "Full",
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "fiscal_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );
  const addPerson = (name: string) => inC(async (tx) => (await tx.insert(person).values({ clubId, name }).returning({ id: person.id }))[0]!.id);
  const addTerm = (personId: string, startDate: string, endDate: string | null, status: TermStatus) =>
    inC((tx) => tx.insert(membershipTerm).values({ clubId, personId, membershipTypeId: typeId, startDate, endDate, status, priceCents: 2500 }));
  const addViewer = async (permissions: Permission[]) => {
    const id = await addPerson("Viewer Sample");
    await inC(async (tx) => {
      const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
      await tx.insert(rolePermission).values(permissions.map((permission) => ({ roleId, permission })));
      await tx.insert(roleGrant).values({ roleId, personId: id });
    });
    return id;
  };
  return { clubId, inC, addPerson, addTerm, addViewer };
}

beforeAll(async () => {
  await migrate();
});

describe("membershipPeriod", () => {
  it("is the membership year from the fiscal year start month", () => {
    expect(membershipPeriod(7, "2026-12-29")).toEqual({ start: "2026-07-01", end: "2027-06-30" });
    expect(membershipPeriod(7, "2026-03-01")).toEqual({ start: "2025-07-01", end: "2026-06-30" });
    expect(membershipPeriod(7, "2026-07-01")).toEqual({ start: "2026-07-01", end: "2027-06-30" });
    expect(membershipPeriod(1, "2026-12-31")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(membershipPeriod(3, "2028-02-29")).toEqual({ start: "2027-03-01", end: "2028-02-29" });
  });
});

describe("dashboard tiles setting", () => {
  it("defaults to members for the count and officers, saves a map with an audit entry and refuses a bad one", async () => {
    const { clubId, inC } = await newClub();
    expect(await inC((tx) => getDashboardTiles(tx))).toEqual({ members: "members", movement: "board", history: "board", officers: "members", arrl: "board" });
    const all = Object.fromEntries(DASHBOARD_TILES.map((tile) => [tile, "members"])) as DashboardTiles;
    await inC((tx) => setDashboardTiles(tx, actor, all));
    expect(await inC((tx) => getDashboardTiles(tx))).toEqual(all);
    const audits = await inC((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, "dashboard.tiles"))),
    );
    expect(audits).toHaveLength(1);
    const missing: Partial<DashboardTiles> = { ...all };
    delete missing.arrl;
    expect(await fieldError(inC((tx) => setDashboardTiles(tx, actor, missing as DashboardTiles)))).toBe("tiles:invalid");
    expect(await fieldError(inC((tx) => setDashboardTiles(tx, actor, { ...all, arrl: "public" as DashboardLevel })))).toBe("tiles:invalid");
    expect(await inC((tx) => getDashboardTiles(tx))).toEqual(all);
  });
});

describe("membershipMovement and membershipHistory", () => {
  it("counts new, renewed and lapsed people this period and members at each month's end", async () => {
    const { inC, addPerson, addTerm } = await newClub();
    // New this period: first counted term starts 2026-07-01.
    const ana = await addPerson("Ana Sample");
    await addTerm(ana, "2026-07-01", "2027-06-30", "active");
    // Renewed: an earlier term, then one starting this period.
    const ben = await addPerson("Ben Sample");
    await addTerm(ben, "2025-07-01", "2026-06-30", "lapsed");
    await addTerm(ben, "2026-07-01", "2027-06-30", "grace");
    // Only a cancelled and a pending term before: new, not renewed.
    const cal = await addPerson("Cal Sample");
    await addTerm(cal, "2025-07-01", "2026-06-30", "cancelled");
    await addTerm(cal, "2025-08-01", "2026-07-31", "pending");
    await addTerm(cal, "2026-09-15", "2027-06-30", "active");
    // Lapsed this period: expired 2026-10-31, nothing current.
    const dee = await addPerson("Dee Sample");
    await addTerm(dee, "2025-11-01", "2026-10-31", "lapsed");
    // Lapsed in the last period: not counted.
    const eli = await addPerson("Eli Sample");
    await addTerm(eli, "2024-07-01", "2025-06-30", "lapsed");
    // Pending only: never counted.
    const fay = await addPerson("Fay Sample");
    await addTerm(fay, "2026-07-01", "2027-06-30", "pending");
    // Never-expiring life member since 2020.
    const gus = await addPerson("Gus Sample");
    await addTerm(gus, "2020-01-01", null, "active");

    expect(await inC((tx) => membershipMovement(tx, today))).toEqual({ period: { start: "2026-07-01", end: "2027-06-30" }, new: 2, renewed: 1, lapsed: 1 });

    const history = await inC((tx) => membershipHistory(tx, today));
    expect(history.map((entry) => entry.month)).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
    ]);
    // Jan–Jun 2026: Ben (old term), Dee, Gus. Jul–Aug: Ana, Ben, Dee, Gus. Sep–Oct: plus Cal. Nov–Dec: Dee gone.
    expect(history.map((entry) => entry.members)).toEqual([3, 3, 3, 3, 3, 3, 4, 4, 5, 5, 4, 4]);
  });

  it("doesn't count a lapsed person who renewed later, or another club's terms", async () => {
    const { inC, addPerson, addTerm } = await newClub();
    const ana = await addPerson("Ana Sample");
    await addTerm(ana, "2025-08-01", "2026-07-31", "lapsed");
    await addTerm(ana, "2026-11-01", "2027-06-30", "active");
    const other = await newClub();
    const theirs = await other.addPerson("Other Sample");
    await other.addTerm(theirs, "2026-07-01", "2027-06-30", "active");
    await other.addTerm(await other.addPerson("Lapsed Sample"), "2025-08-01", "2026-08-31", "lapsed");
    expect(await inC((tx) => membershipMovement(tx, today))).toMatchObject({ new: 0, renewed: 1, lapsed: 0 });
    // Ana's lapsed term covers Jan–Jul and her new one Nov–Dec; the other club's terms never show here.
    expect((await inC((tx) => membershipHistory(tx, today))).map((entry) => entry.members)).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1]);
    expect(await other.inC((tx) => membershipMovement(tx, today))).toMatchObject({ new: 1, renewed: 0, lapsed: 1 });
  });
});

describe("dashboardViewerLevel and dashboardFor", () => {
  it("shows each viewer the tiles their level may see, and nothing with the membership module off", async () => {
    const { inC, addPerson, addTerm, addViewer } = await newClub();
    const member = await addPerson("Member Sample");
    await addTerm(member, "2026-07-01", "2027-06-30", "active");
    await inC((tx) => updateMemberRecord(tx, actor, member, { arrlMember: true }));
    const board = await addViewer(["membership.view"]);
    const inGrace = await addPerson("Grace Sample");
    await addTerm(inGrace, "2025-07-01", "2026-06-30", "lapsed");
    await addTerm(inGrace, "2026-07-01", "2026-12-01", "grace");
    const lapsed = await addPerson("Lapsed Sample");
    await addTerm(lapsed, "2025-07-01", "2026-08-31", "lapsed");
    const applicant = await addPerson("Applicant Sample");
    await addTerm(applicant, "2026-07-01", "2027-06-30", "pending");
    const president = await inC((tx) => createPosition(tx, actor, "President"));
    await inC((tx) => movePosition(tx, actor, president, member, "2026-01-01"));

    expect(await inC((tx) => dashboardViewerLevel(tx, board))).toBe("board");
    expect(await inC((tx) => dashboardViewerLevel(tx, member))).toBe("members");
    expect(await inC((tx) => dashboardViewerLevel(tx, inGrace))).toBe("members");
    expect(await inC((tx) => dashboardViewerLevel(tx, lapsed))).toBeNull();
    expect(await inC((tx) => dashboardViewerLevel(tx, applicant))).toBeNull();

    const boardView = await inC((tx) => dashboardFor(tx, board, today));
    expect(boardView.level).toBe("board");
    expect(boardView.tiles.map((tile) => tile.tile)).toEqual(["members", "movement", "history", "officers", "arrl"]);
    expect(boardView.tiles).toContainEqual({ tile: "members", members: 2 });
    expect(boardView.tiles).toContainEqual({ tile: "movement", period: { start: "2026-07-01", end: "2027-06-30" }, new: 1, renewed: 1, lapsed: 1 });
    expect(boardView.tiles).toContainEqual({ tile: "history", history: await inC((tx) => membershipHistory(tx, today)) });
    expect(boardView.tiles).toContainEqual({ tile: "arrl", voting: 2, arrl: 1, share: 0.5 });
    expect(boardView.tiles).toContainEqual({
      tile: "officers",
      officers: [{ positionId: president, positionName: "President", personId: member, personName: "Member Sample", startDate: "2026-01-01" }],
    });

    // A tile the viewer may not see is never read.
    const hidden = (["movement", "history", "arrl"] as const).map((tile) => vi.spyOn(tileReaders, tile));
    const memberView = await inC((tx) => dashboardFor(tx, member, today));
    for (const spy of hidden) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(memberView.tiles).toEqual([boardView.tiles[0], boardView.tiles[3]]);
    await inC((tx) => setDashboardTiles(tx, actor, { members: "board", movement: "board", history: "members", officers: "board", arrl: "members" }));
    expect((await inC((tx) => dashboardFor(tx, member, today))).tiles.map((tile) => tile.tile)).toEqual(["history", "arrl"]);
    expect(await inC((tx) => dashboardFor(tx, applicant, today))).toEqual({ level: null, tiles: [] });

    await inC((tx) => setModuleEnabled(tx, actor, "membership", false));
    expect(await inC((tx) => dashboardViewerLevel(tx, member))).toBeNull();
    expect(await inC((tx) => dashboardFor(tx, board, today))).toEqual({ level: null, tiles: [] });
  });
});
