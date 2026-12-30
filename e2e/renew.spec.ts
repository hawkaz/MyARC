import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, withClub } from "../src/db/index.ts";
import { clubDate, createMembershipTerm, createMembershipType } from "../src/lib/membership/index.ts";
import { createRenewalLink } from "../src/lib/membership/renewal-links.ts";
import { recordEvent } from "../src/lib/payments/index.ts";
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { retireType, SAMPLE_PAYMENT_INSTRUCTIONS as MANUAL, seedClub } from "./support/seed.ts";

// The one-click renewal page (P1-12, docs/specs/renewal-links.md). WCAG 2.2 AA is the floor (ADR 0013).
// Sample data only. The member is signed out throughout: the link is all they have.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const r = messages.renewal;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// The club is shared with the join tests, which list every type on offer: each test's type is retired when it ends.
const typesMade: string[] = [];
test.afterEach(async () => {
  for (const typeId of typesMade.splice(0)) await retireType(clubId, typeId);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

/** A member with a current term joining today, on a type of their own, and a renewal link to it. */
async function linkedMember(name: string, priceCents = 2500): Promise<{ termId: string; token: string }> {
  const today = clubDate(new Date(), await getSetting(clubId, "club.timeZone"));
  return withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Individual ${name}`,
      priceCents,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    typesMade.push(typeId);
    const [row] = await tx.insert(person).values({ clubId, name, email: `member-${randomBytes(4).toString("hex")}@example.org` }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate: today, status: "active" });
    return { termId, token: await createRenewalLink(tx, termId, today) };
  });
}

/** The renewal payment, as a verified webhook records it. */
const pay = (termId: string) =>
  withClub(clubId, (tx) =>
    recordEvent(tx, "test", {
      kind: "payment",
      eventId: `evt_${randomBytes(6).toString("hex")}`,
      type: "checkout.completed",
      providerPaymentId: `pay_${randomBytes(6).toString("hex")}`,
      grossCents: 2500,
      feeCents: 0,
      currency: "USD",
      paidAt: new Date(),
      payerPersonId: null,
      purposeType: "renewal",
      purposeId: termId,
    }),
  );

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`renewal page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    // The processors' keys are shared with the payment settings tests, so the buttons are checked in the unit tests
    // (load.test.ts, pay-action.test.ts); this checks the page, the return from checkout and the refusal.
    test("a member opens the link, sees their renewal and how to pay, and sees it paid back from checkout", async ({ page }, info) => {
      await setSetting(clubId, "payments.manualInstructions", MANUAL);
      const name = `Pat ${run} ${info.project.name} ${colorScheme}`;
      const { termId, token } = await linkedMember(name);
      await page.goto(`/renew/${token}`);
      await expect(page.getByRole("heading", { level: 1, name: r.title })).toBeVisible();
      await expect(page.getByText(name, { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: fill(r.payTitle, { amount: "$25.00" }) })).toBeVisible();
      await expect(page.getByText(MANUAL)).toBeVisible();
      await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expectAccessible(page);
      await shot(page, "renew", info.project.name, colorScheme);

      await page.goto(`/renew/${token}?checkout=cancelled`);
      await expect(page.getByText(r.cancelledText)).toBeVisible();
      await page.goto(`/renew/${token}?payError=failed`);
      await expect(page.getByText(r.payErrors.failed)).toBeVisible();
      await expectAccessible(page);

      // Back from checkout before the webhook: no processor is offered, and the page reads itself again.
      await page.goto(`/renew/${token}?checkout=done`);
      await expect(page.getByText(r.confirmingText)).toBeVisible();
      await expect(page.getByRole("button", { name: /^Pay with / })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "renew-confirming", info.project.name, colorScheme);
      await pay(termId);
      await expect(page.getByText(r.paid, { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(name)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "renew-paid", info.project.name, colorScheme);

      // Used up: the link opens nothing any more.
      await page.goto(`/renew/${token}`);
      await expect(page.getByRole("heading", { level: 1, name: r.refusedTitle })).toBeVisible();
    });

    test("a changed or unknown link is refused, naming nobody", async ({ page }, info) => {
      const name = `Sam ${run} ${info.project.name} ${colorScheme}`;
      const { token } = await linkedMember(name);
      const last = token.at(-1) === "A" ? "B" : "A";
      await page.goto(`/renew/${token.slice(0, -1)}${last}`);
      await expect(page.getByRole("heading", { level: 1, name: r.refusedTitle })).toBeVisible();
      await expect(page.getByText(r.refusedText)).toBeVisible();
      await expect(page.getByRole("link", { name: r.signIn })).toHaveAttribute("href", "/sign-in");
      await expect(page.getByText(name)).toHaveCount(0);
      await expect(page.getByRole("button")).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "renew-refused", info.project.name, colorScheme);
    });

    test("with nothing due, the page says so and offers no way to pay", async ({ page }, info) => {
      const { token } = await linkedMember(`Lee ${run} ${info.project.name} ${colorScheme}`, 0);
      await page.goto(`/renew/${token}`);
      await expect(page.getByText(r.payErrors.notDue)).toBeVisible();
      await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
      await expect(page.getByText(r.noWays)).toHaveCount(0);
      await expectAccessible(page);
    });
  });
}

test("a member reaches sign-in from a refused link with the keyboard alone", async ({ page }) => {
  await page.goto(`/renew/${"A".repeat(43)}`);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: messages.signIn.skip })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: r.signIn })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-in$/);
});

