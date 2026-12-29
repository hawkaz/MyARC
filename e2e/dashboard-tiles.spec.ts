import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import { createMembershipTerm, createMembershipType } from "../src/lib/membership/index.ts";
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { addMember, personIdOf, revokeMemberRole, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// These change club-wide tile visibility, so they run with the branding tests, one project at a time, in order,
// and put the default back at the end for e2e/dashboard.spec.ts.
test.describe.configure({ mode: "serial" });

const v = messages.dashboardTiles;
const tiles = messages.dashboard.tiles;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const defaults = { members: "members", movement: "board", history: "board", officers: "members", arrl: "board" } as const;
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await setSetting(clubId, "dashboard.tiles", defaults);
});
test.afterAll(async () => {
  await setSetting(clubId, "dashboard.tiles", defaults);
});

/** Picks a level for a tile in its select, whose name is its value, then its label. */
async function choose(page: Page, tile: string, level: string) {
  await page.getByRole("button", { name: new RegExp(`${tile}$`) }).click();
  await page.getByRole("option", { name: level }).click();
}

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

async function addCurrentMember(): Promise<string> {
  const email = await addMember(clubId, "member", "Dashboard Tiles Member");
  const personId = await personIdOf(clubId, email);
  await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Dashboard tiles ${randomBytes(3).toString("hex")}`,
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    await createMembershipTerm(tx, "system", { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
  });
  return email;
}

test("someone without membership.manage gets not found on the tiles screen", async ({ page }) => {
  await signIn(page, await addMember(clubId, "member", "Dashboard Tiles Member"));
  expect((await page.goto("/admin/dashboard"))?.status()).toBe(404);
});

test("a save after membership.manage is taken away changes nothing and says so", async ({ page }) => {
  const email = await addMember(clubId, "membershipManager", "Dashboard Tiles Revoked");
  await signIn(page, email);
  await page.goto("/admin/dashboard");
  await choose(page, tiles.arrl.title, v.levels.members);
  await revokeMemberRole(clubId, email, "membershipManager");
  await page.getByRole("button", { name: v.save }).click();
  await expect(page.getByText(v.forbidden)).toBeVisible();
  expect((await getSetting(clubId, "dashboard.tiles")).arrl).toBe("board");
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`dashboard tiles, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager shows members by month to members, and a member then sees it", async ({ page, browser }, info) => {
      await signIn(page, await addMember(clubId, "membershipManager", `Dashboard Tiles Manager ${colorScheme}`));
      await page.goto("/admin/dashboard");
      await expect(page.getByRole("heading", { level: 1, name: v.title })).toBeVisible();
      await expect(page.getByRole("button", { name: new RegExp(`${tiles.history.title}$`) })).toContainText(v.levels.board);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/dashboard-tiles-settings-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await choose(page, tiles.history.title, v.levels.members);
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByText(v.saved)).toBeVisible();
      await expect(page.getByText(v.savedShown.replace("{tiles}", [tiles.members.title, tiles.history.title, tiles.officers.title].join(", ")))).toBeVisible();
      expect((await getSetting(clubId, "dashboard.tiles")).history).toBe("members");
      await expectAccessible(page);

      const member = await browser.newPage();
      await signIn(member, await addCurrentMember());
      await expect(member.getByRole("heading", { level: 2, name: tiles.history.title })).toBeVisible();
      await expect(member.getByRole("heading", { level: 2, name: tiles.arrl.title })).toHaveCount(0);
      await member.close();

      // Back to the default for the next run of this test.
      await choose(page, tiles.history.title, v.levels.board);
      await page.getByRole("button", { name: v.save }).click();
      await expect(page.getByText(v.savedShown.replace("{tiles}", [tiles.members.title, tiles.officers.title].join(", ")))).toBeVisible();
    });
  });
}
