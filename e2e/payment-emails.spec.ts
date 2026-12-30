import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { setSetting } from "../src/lib/settings/index.ts";
import { addMember, ensurePosition, givePosition, seedClub, setMemberEmail } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Changes the club's payments.noticePositions, so it runs in the one-worker group (playwright.config.ts)
// and puts the default back at the end. WCAG 2.2 AA is the floor (ADR 0013). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.paymentSettings;
const e = messages.paymentEmails;
const CLERK = "Sample Payments Clerk";

let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await ensurePosition(clubId, CLERK);
});

test.afterAll(async () => {
  await setSetting(clubId, "payments.noticePositions", ["Treasurer"]);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`payment emails, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the treasurer chooses which positions are emailed about payments", async ({ page }, info) => {
      await setSetting(clubId, "payments.noticePositions", ["Treasurer"]);
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/admin/payments");
      const section = page.getByRole("region", { name: p.noticeTitle });
      await expect(section.getByText(p.noticeIntro)).toBeVisible();
      const group = section.getByRole("group", { name: p.noticeLegend });
      const clerk = group.getByRole("checkbox", { name: CLERK, exact: true });
      await expect(clerk).not.toBeChecked();
      // By keyboard alone: Space ticks the box, Enter on Save sends it.
      await clerk.focus();
      await page.keyboard.press("Space");
      await expect(clerk).toBeChecked();
      await section.getByRole("button", { name: p.noticeSave }).focus();
      await page.keyboard.press("Enter");
      await expect(section.getByText(p.noticeSaved)).toBeVisible();
      await expect(section.getByText(p.noticeSavedTo.split("{positions}")[0]!)).toContainText(CLERK);
      await page.reload();
      await expect(page.getByRole("region", { name: p.noticeTitle }).getByRole("checkbox", { name: CLERK, exact: true })).toBeChecked();
      await expectAccessible(page);
      await shot(page, "payment-email-positions", info.project.name, colorScheme);

      // Clearing every box says no payment emails are sent.
      const again = page.getByRole("region", { name: p.noticeTitle });
      const ticked = again.getByRole("checkbox", { checked: true });
      // One at a time from the first: unticking one changes which boxes the locator finds.
      while ((await ticked.count()) > 0) {
        const name = (await ticked.first().getAttribute("aria-label")) ?? (await ticked.first().evaluate((box) => box.closest("label")?.textContent ?? ""));
        await again.getByText(name, { exact: true }).click();
      }
      await again.getByRole("button", { name: p.noticeSave }).click();
      await expect(again.getByText(p.noticeSavedNone)).toBeVisible();
      await expectAccessible(page);
    });

    test("a position holder chooses a daily summary, and someone else is told they get none", async ({ page }, info) => {
      await setSetting(clubId, "payments.noticePositions", ["Treasurer", CLERK]);
      const email = await addMember(clubId, undefined, "Sam Sample");
      await givePosition(clubId, await ensurePosition(clubId, CLERK), email);
      await signIn(page, email);
      // Every signed-in person finds the page in the menu.
      await page.getByRole("link", { name: messages.nav.paymentEmails, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/account/payment-emails");
      await expect(page.getByRole("heading", { level: 1, name: e.title })).toBeVisible();
      await expect(page.getByText(e.intro.replace("{positions}", CLERK))).toBeVisible();
      const choice = page.getByRole("radiogroup", { name: e.label });
      await expect(choice.getByRole("radio", { name: e.each })).toBeChecked();
      // By keyboard alone: arrow keys move the choice, Enter on Save sends it.
      await choice.getByRole("radio", { name: e.each }).focus();
      await page.keyboard.press("ArrowDown");
      await expect(choice.getByRole("radio", { name: e.daily })).toBeChecked();
      await page.getByRole("button", { name: e.save }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(e.savedDaily)).toBeVisible();
      await expect(page.getByRole("radiogroup", { name: e.label }).getByRole("radio", { name: e.daily })).toBeChecked();
      await expectAccessible(page);
      await shot(page, "payment-emails", info.project.name, colorScheme);

      await page.context().clearCookies();
      await signIn(page, await addMember(clubId));
      await page.goto("/account/payment-emails");
      await expect(page.getByText(e.notRecipient)).toBeVisible();
      await expectAccessible(page);
    });

    test("someone whose account has no email address is warned that no payment email can reach them", async ({ page }) => {
      const email = await addMember(clubId);
      await signIn(page, email);
      await setMemberEmail(clubId, email, "");
      await page.goto("/account/payment-emails");
      await expect(page.getByText(e.noEmailTitle)).toBeVisible();
      await expect(page.getByText(e.noEmail)).toBeVisible();
      await expectAccessible(page);
    });
  });
}
