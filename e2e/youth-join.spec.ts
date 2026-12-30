import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub, youthConsent } from "../src/db/index.ts";
import { retireMembershipType } from "../src/lib/membership/index.ts";
import { setSetting } from "../src/lib/settings/index.ts";
import { addMembershipType, dbToday, seedClub } from "./support/seed.ts";

// The join form with youth membership on (P1-20, docs/specs/youth-consent.md, part 3). It switches
// youth membership on for the whole club, so it runs in the one-worker branding projects and
// switches it off again. Sample data only.
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const y = messages.youthJoin;
const j = messages.join;
let clubId: string;
let typeId: string;
let today: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  typeId = await addMembershipType(clubId, { name: `Youth test ${Date.now()}` });
  today = await dbToday(clubId);
  await setSetting(clubId, "membership.youth", true);
});
test.afterAll(async () => {
  await setSetting(clubId, "membership.youth", false);
  await withClub(clubId, (tx) => retireMembershipType(tx, "system", typeId));
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}
const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project.replace("-branding", "")}-${theme}.png`, fullPage: true });
const yearsAgo = (years: number) => `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;

test("an applicant of 13 or over goes on to the usual form", async ({ page }) => {
  await page.goto("/join");
  await expect(page.getByRole("heading", { level: 1, name: y.ageTitle })).toBeVisible();
  await page.getByRole("textbox", { name: y.dateOfBirth }).fill(yearsAgo(14));
  await page.getByRole("button", { name: y.continue }).click();
  await expect(page.getByRole("heading", { level: 1, name: j.steps.type })).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join form with youth membership, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an applicant under 13 gives only a guardian's name and email, by keyboard", async ({ page }, info) => {
      const guardianEmail = `guardian-${info.project.name}-${colorScheme}-${Date.now()}@example.org`;
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name.startsWith("phone") ? 121 : 120}` });
      await page.goto("/join");
      await page.waitForLoadState("networkidle");
      const date = page.getByRole("textbox", { name: y.dateOfBirth });
      await expectAccessible(page);
      await shot(page, "join-youth-age", info.project.name, colorScheme);

      // An empty date is refused next to the field and in the summary.
      await page.getByRole("button", { name: y.continue }).click();
      await expect(page.getByRole("alert").getByRole("link", { name: `${y.dateOfBirth}: ${y.errors.dateOfBirth.required}` })).toBeVisible();
      await expect(date).toHaveAttribute("aria-invalid", "true");

      await date.focus();
      await page.keyboard.type(yearsAgo(10));
      await page.keyboard.press("Enter");
      const heading = page.getByRole("heading", { level: 1, name: y.guardianTitle });
      await expect(heading).toBeFocused();
      // Nothing about the child is asked but the date of birth.
      await expect(page.getByRole("textbox")).toHaveCount(2);
      await expectAccessible(page);
      await shot(page, "join-youth-guardian", info.project.name, colorScheme);

      await page.getByRole("textbox", { name: y.guardianName }).fill("Sam Sample");
      await page.getByRole("textbox", { name: y.guardianEmail }).fill(guardianEmail);
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: y.send }).click();
      await expect(page.getByRole("heading", { level: 1, name: y.sentTitle })).toBeFocused();
      await expect(page.getByText(y.sentBody.replace("{email}", guardianEmail))).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-youth-sent", info.project.name, colorScheme);
      const rows = await withClub(clubId, (tx) => tx.select().from(youthConsent).where(eq(youthConsent.guardianEmail, guardianEmail)));
      expect(rows).toMatchObject([{ dateOfBirth: yearsAgo(10), guardianName: "Sam Sample", consentedAt: null }]);
    });
  });
}
