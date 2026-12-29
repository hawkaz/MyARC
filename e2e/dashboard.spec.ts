import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { createMembershipTerm, createMembershipType } from "../src/lib/membership/index.ts";
import { withClub } from "../src/db/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// The membership tiles (docs/specs/membership-dashboard.md), with the default tile visibility:
// members see the member count and officers; the board sees every tile. Counts depend on what
// other test files add to the shared club, so this checks which tiles show, not their numbers.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const tiles = messages.dashboard.tiles;
const titles = [tiles.members.title, tiles.movement.title, tiles.history.title, tiles.officers.title, tiles.arrl.title];

let clubId: string;
let typeId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  typeId = await withClub(clubId, (tx) =>
    createMembershipType(tx, "system", {
      name: `Dashboard ${randomBytes(3).toString("hex")}`,
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );
});

async function addCurrentMember(roleKey?: string): Promise<string> {
  const email = await addMember(clubId, roleKey, "Dashboard Sample");
  const personId = await personIdOf(clubId, email);
  await withClub(clubId, (tx) => createMembershipTerm(tx, "system", { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" }));
  return email;
}

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const tileHeadings = (page: Page) => page.locator("section.ma-card h2").allTextContents();

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership dashboard, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the board sees every tile, with the chart's table and sentence", async ({ page }, info) => {
      await signIn(page, await addCurrentMember("membershipManager"));
      await expect(page.getByRole("heading", { level: 2, name: tiles.members.title, exact: true })).toBeVisible();
      expect((await tileHeadings(page)).filter((heading) => titles.includes(heading))).toEqual(titles);
      // The bars are hidden from screen readers; the sentence and the table carry the same numbers.
      const chart = page.getByRole("figure");
      await expect(chart.locator("figcaption")).toContainText(/members? in /);
      // The table opens from its disclosure, by keyboard.
      const show = page.getByRole("button", { name: tiles.history.show });
      await expect(show).toHaveAttribute("aria-expanded", "false");
      await show.focus();
      await page.keyboard.press("Enter");
      await expect(show).toHaveAttribute("aria-expanded", "true");
      const table = page.getByRole("region", { name: tiles.history.table });
      await expect(table.getByRole("row")).toHaveCount(13);
      await expect(table.getByRole("columnheader", { name: tiles.history.month })).toBeVisible();
      await expect(page.getByText(tiles.movement.renewed, { exact: true })).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/dashboard-tiles-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });

    test("a member sees only the tiles shown to members", async ({ page }, info) => {
      await signIn(page, await addCurrentMember());
      await expect(page.getByRole("heading", { level: 2, name: tiles.officers.title })).toBeVisible();
      expect((await tileHeadings(page)).filter((heading) => titles.includes(heading))).toEqual([tiles.members.title, tiles.officers.title]);
      await expect(page.getByRole("figure")).toHaveCount(0);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/dashboard-member-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });

    test("someone without a current term sees no membership tiles", async ({ page }) => {
      await signIn(page, await addMember(clubId, undefined, "Applicant Sample"));
      await expect(page.getByRole("heading", { level: 2, name: messages.dashboard.emptyTitle })).toBeVisible();
      expect((await tileHeadings(page)).filter((heading) => titles.includes(heading))).toEqual([]);
      await expectAccessible(page);
    });
  });
}
