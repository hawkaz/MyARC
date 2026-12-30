import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, refundRequest, withClub } from "../src/db/index.ts";
import { recordEvent } from "../src/lib/payments/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.paymentList;
const path = "/finance/payments";
// The database outlives a run, so each run's sample people get their own names.
// Lowercase with a "t" in front, so no name reads like a call sign.
const run = `t${randomBytes(2).toString("hex")}`;
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) => page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

/** A day of its own in 2010, so this test's filter shows only its own payments. */
const dayOf = () => {
  const day = new Date(Date.UTC(2010, 0, 1) + Math.floor(Math.random() * 360) * 86_400_000);
  return day.toISOString().slice(0, 10);
};

/**
 * A member with, at 19:00 UTC on day (midday in a US club's zone): a Square payment refunded in full, a check payment
 * refunded in part, and a Stripe payment with a refund asked of Stripe that its webhook hasn't confirmed; and a Stripe payout.
 */
async function seedPayments(name: string, day: string): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name, email: `payer-${randomUUID()}@example.org` }).returning({ id: person.id });
    const paidAt = new Date(`${day}T19:00:00Z`);
    const pay = async (provider: string, grossCents: number, feeCents: number, refundCents: number) => {
      const providerPaymentId = `pay_${randomUUID()}`;
      await recordEvent(tx, provider, { kind: "payment", eventId: `evt_${randomUUID()}`, type: "sample", providerPaymentId, grossCents, feeCents, currency: "USD", paidAt, payerPersonId: row!.id, purposeType: "dues", purposeId: null });
      if (refundCents > 0) await recordEvent(tx, provider, { kind: "refund", eventId: `evt_${randomUUID()}`, type: "sample", providerPaymentId, providerRefundId: `re_${randomUUID()}`, amountCents: refundCents, feeReturnedCents: 0, refundedAt: paidAt });
      return providerPaymentId;
    };
    await pay("square", 5000, 175, 5000);
    await pay("check", 2400, 0, 1000);
    const stripe = await pay("stripe", 3000, 117, 0);
    const { rows } = await tx.execute<{ id: string }>(sql`select id from payment where provider = 'stripe' and provider_payment_id = ${stripe}`);
    await tx.insert(refundRequest).values({ paymentId: rows[0]!.id, key: randomUUID(), amountCents: 500, method: "processor", providerRefundId: `re_${randomUUID()}`, requestedByPersonId: row!.id });
    await recordEvent(tx, "stripe", { kind: "payout", eventId: `evt_${randomUUID()}`, type: "sample", providerPayoutId: `po_${randomUUID()}`, amountCents: 4321, currency: "USD", arrivedAt: paidAt });
    return row!.id;
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`payment list, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the treasurer sees gross, fee, net and refunds, and filters by status", async ({ page }, info) => {
      const name = `Robin ${run} ${info.project.name} ${colorScheme}`;
      const day = dayOf();
      await seedPayments(name, day);
      await signIn(page, await addMember(clubId, "treasurer"));
      await expect(page.getByRole("link", { name: messages.nav.paymentList, includeHidden: true }).first()).toHaveAttribute("href", path);
      await page.goto(`${path}?from=${day}&to=${day}`);
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      const rows = page.getByRole("region", { name: m.paymentsTable }).getByRole("row", { name: new RegExp(name) });
      const square = rows.filter({ hasText: m.providers.square });
      for (const amount of ["$50.00", "$1.75", "$48.25", m.statuses.refunded]) await expect(square).toContainText(amount);
      const check = rows.filter({ hasText: m.providers.check });
      await expect(check).toContainText(m.statuses.partlyRefunded);
      await expect(check).toContainText(fill(m.refunded, { amount: "$10.00" }));
      await expect(rows.filter({ hasText: m.providers.stripe })).toContainText(fill(m.pending, { amount: "$5.00" }));
      await expect(page.getByRole("region", { name: m.payouts }).getByRole("row").filter({ hasText: "$43.21" })).toContainText(m.providers.stripe);
      await expectAccessible(page);
      await shot(page, "payment-list", info.project.name, colorScheme);

      // By keyboard alone: choose Refunded in the status filter and send the form; the dates stay.
      const status = page.getByRole("button", { name: new RegExp(m.status) });
      await status.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: m.statuses.refunded, exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: m.filter }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/status=refunded/);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(m.providers.square);
      await expect(page.getByLabel(m.from)).toHaveValue(day);
      await expect(page.getByLabel(m.to)).toHaveValue(day);

      // The method filter narrows payments and payouts, and keeps its choice.
      await page.goto(`${path}?from=${day}&to=${day}&provider=check`);
      await expect(rows).toHaveCount(1);
      await expect(page.getByRole("button", { name: new RegExp(m.provider) })).toContainText(m.providers.check);
      await expect(page.getByText(m.emptyPayouts)).toBeVisible();

      // A value that can't be read is ignored: the filter shows empty and every status shows.
      await page.goto(`${path}?from=${day}&to=${day}&status=bogus`);
      await expect(rows).toHaveCount(3);
      await expect(page.getByRole("button", { name: new RegExp(m.status) })).toContainText(m.allStatuses);

      // Nothing matches: say so and offer to clear the filters.
      await page.goto(`${path}?from=${day}&to=${day}&provider=paypal`);
      await expect(page.getByText(m.empty)).toBeVisible();
      await expect(page.getByRole("link", { name: m.clear })).toHaveAttribute("href", path);
      await expectAccessible(page);
      await shot(page, "payment-list-empty", info.project.name, colorScheme);
    });

    test("the membership manager sees the refunded payments on the member record", async ({ page }, info) => {
      const name = `Casey ${run} ${info.project.name} ${colorScheme}`;
      const personId = await seedPayments(name, dayOf());
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto(`/membership/members/${personId}`);
      const section = page.getByRole("region", { name: messages.members.payments });
      await expect(section.getByRole("row").filter({ hasText: m.providers.square })).toContainText(m.statuses.refunded);
      await expect(section.getByRole("row").filter({ hasText: m.providers.check })).toContainText(m.statuses.partlyRefunded);
      await expectAccessible(page);
      await shot(page, "member-payments", info.project.name, colorScheme);

      // A member who never paid: the section says so.
      const none = await withClub(clubId, async (tx) => (await tx.insert(person).values({ clubId, name: `Dana ${run}`, email: `none-${randomUUID()}@example.org` }).returning({ id: person.id }))[0]!.id);
      await page.goto(`/membership/members/${none}`);
      await expect(page.getByText(messages.members.noPayments)).toBeVisible();
    });
  });
}

test("someone without finance.view gets a page not found, and no menu item", async ({ page }) => {
  await signIn(page, await addMember(clubId, "membershipManager"));
  await expect(page.getByRole("link", { name: messages.nav.approvals, includeHidden: true }).first()).toBeAttached();
  await expect(page.getByRole("link", { name: messages.nav.paymentList, includeHidden: true })).toHaveCount(0);
  const response = await page.goto(path);
  expect(response?.status()).toBe(404);
});
