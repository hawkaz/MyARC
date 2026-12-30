import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, seedClub, setMembershipModule } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// The youth membership switch (P1-20, docs/specs/youth-consent.md, part 2). It changes the join
// form for the whole club, so it runs in the one-worker branding projects and ends switched off.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const y = messages.youthSettings;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});
// Each test starts from the default, with the membership module on (join-closed switches it off),
// and the file leaves youth membership off for the tests after it.
test.beforeEach(async () => {
  await setMembershipModule(clubId, true);
  await setSetting(clubId, "membership.youth", false);
});
test.afterAll(async () => {
  await setSetting(clubId, "membership.youth", false);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project.replace("-branding", "")}-${theme}.png`, fullPage: true });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`youth membership, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a membership manager switches youth membership on and off by keyboard", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.getByRole("link", { name: messages.nav.youthMembership, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/admin/membership/youth");
      await expect(page.getByRole("heading", { level: 1, name: y.title })).toBeVisible();
      await expect(page.getByText(y.law)).toBeVisible();
      const box = page.getByRole("checkbox", { name: y.enabled });
      await expect(box).not.toBeChecked();
      await expectAccessible(page);
      await shot(page, "youth-settings", info.project.name, colorScheme);

      await box.focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: y.save })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: y.savedOn })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "youth-settings-saved", info.project.name, colorScheme);
      await page.reload();
      await expect(box).toBeChecked();

      // React Aria's input is visually hidden under its box, so it is changed by keyboard, as a person would.
      await box.focus();
      await page.keyboard.press("Space");
      await expect(box).not.toBeChecked();
      await page.getByRole("button", { name: y.save }).click();
      await expect(page.getByRole("status").filter({ hasText: y.savedOff })).toBeVisible();
      await page.reload();
      await expect(box).not.toBeChecked();
    });
  });
}

test("someone without membership.manage gets no menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.youthMembership, includeHidden: true })).toHaveCount(0);
  const response = await page.goto("/admin/membership/youth");
  expect(response?.status()).toBe(404);
});
