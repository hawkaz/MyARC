import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// The renewal settings screen (P1-11, docs/specs/renewals.md, part 3).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const r = messages.renewalSettings;

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

// Every run saves the same values, so runs in parallel can't see each other's changes.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`renewal settings, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a membership manager is told what's wrong, fixes it by keyboard and saves", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.getByRole("link", { name: messages.nav.renewals, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/admin/membership/renewals");
      await expect(page.getByRole("heading", { level: 1, name: r.title })).toBeVisible();
      const days = page.getByRole("textbox", { name: r.reminderDays });
      const grace = page.getByRole("textbox", { name: r.graceDays });
      const notice = page.getByRole("textbox", { name: r.lapseNotice });
      await expect(days).toHaveValue(/^\d+(, \d+)*$/);
      await expectAccessible(page);
      await shot(page, "renewal-settings", info.project.name, colorScheme);

      await days.fill("30, 0");
      await grace.fill("a month");
      await page.getByRole("button", { name: r.save }).click();
      const summary = page.getByRole("alert").filter({ hasText: r.invalid });
      await expect(summary.getByRole("link", { name: r.errors.reminderDays.outOfRange })).toBeVisible();
      await expect(summary.getByRole("link", { name: r.errors.graceDays.outOfRange })).toBeVisible();
      await expect(days).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await shot(page, "renewal-settings-error", info.project.name, colorScheme);

      // The summary's link takes the keyboard to the field.
      await summary.getByRole("link", { name: r.errors.reminderDays.outOfRange }).click();
      await expect(days).toBeFocused();
      await days.fill("30, 14, 3");
      await grace.focus();
      await grace.fill("30");
      await notice.focus();
      await notice.fill("To rejoin, come to the next club meeting.");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: r.save })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: r.saved })).toBeVisible();
      await expect(summary).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "renewal-settings-saved", info.project.name, colorScheme);
      await page.reload();
      await expect(days).toHaveValue("30, 14, 3");
      await expect(notice).toHaveValue("To rejoin, come to the next club meeting.");
    });
  });
}

test("someone without membership.manage gets no menu item and no page", async ({ page }) => {
  await signIn(page, await addMember(clubId, "treasurer"));
  await expect(page.getByRole("link", { name: messages.nav.renewals, includeHidden: true })).toHaveCount(0);
  const response = await page.goto("/admin/membership/renewals");
  expect(response?.status()).toBe(404);
});
