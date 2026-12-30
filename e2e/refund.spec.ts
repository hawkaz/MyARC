import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, withClub } from "../src/db/index.ts";
import { recordEvent } from "../src/lib/payments/index.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample data only. A refund through a processor would call
// it, so these tests refund by hand; the unit tests cover processor refunds with the test adapter.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.refund;
const l = messages.paymentList;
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

/** A payment of grossCents by a new member, three days ago, optionally refunded in full; returns its ID. */
async function paid(name: string, provider: string, grossCents: number, feeCents: number, refundedInFull = false): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name, email: `payer-${randomUUID()}@example.org` }).returning({ id: person.id });
    const providerPaymentId = `pay_${randomUUID()}`;
    const paidAt = new Date(Date.now() - 3 * 86_400_000);
    await recordEvent(tx, provider, { kind: "payment", eventId: `evt_${randomUUID()}`, type: "sample", providerPaymentId, grossCents, feeCents, currency: "USD", paidAt, payerPersonId: row!.id, purposeType: "dues", purposeId: null });
    if (refundedInFull) await recordEvent(tx, provider, { kind: "refund", eventId: `evt_${randomUUID()}`, type: "sample", providerPaymentId, providerRefundId: `re_${randomUUID()}`, amountCents: grossCents, feeReturnedCents: 0, refundedAt: paidAt });
    const { rows } = await tx.execute<{ id: string }>(sql`select id from payment where provider = ${provider} and provider_payment_id = ${providerPaymentId}`);
    return rows[0]!.id;
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`refunding a payment, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the treasurer refunds part of a check payment by hand, after fixing what was wrong", async ({ page }, info) => {
      const name = `Morgan ${run} ${info.project.name} ${colorScheme}`;
      const id = await paid(name, "check", 2400, 0);
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto("/finance/payments?provider=check");
      await page.getByRole("link", { name: new RegExp(`^${fill(l.refundLabel, { payer: name, date: ".*" })}$`) }).click();
      await expect(page).toHaveURL(new RegExp(`/finance/payments/${id}/refund$`));
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(page.getByLabel(m.fields.amount)).toHaveValue("24.00");
      // The form starts on the club's today, which can differ from the database server's date.
      const today = await page.getByLabel(m.fields.refundedOn).inputValue();
      await expectAccessible(page);
      await shot(page, "refund", info.project.name, colorScheme);

      // More than is left and no method: nothing to confirm, so the check answers at once and links to the field.
      await page.getByLabel(m.fields.amount).fill("30.00");
      await page.getByRole("button", { name: m.submit }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      const summary = page.getByRole("alert").filter({ hasText: m.invalid });
      await expect(summary.getByRole("link", { name: m.errors.method })).toHaveAttribute("href", "#refund-method");
      await summary.getByRole("link", { name: m.errors.method }).click();
      await expect(page.getByRole("radio", { name: m.methods.check })).toBeFocused();
      // An amount that can't be read and a date before the payment are named too, each linked to its field.
      await page.getByLabel(m.fields.amount).fill("ten dollars");
      await page.getByLabel(m.fields.refundedOn).fill("2001-01-01");
      await page.getByRole("button", { name: m.submit }).click();
      const again = page.getByRole("alert").filter({ hasText: m.invalid });
      await expect(again.getByRole("link", { name: fill(m.errors.amountCents, { left: "$24.00" }) })).toHaveAttribute("href", "#refund-amount");
      await expect(again.getByRole("link", { name: m.errors.refundedOn })).toHaveAttribute("href", "#refund-date");
      await page.getByLabel(m.fields.refundedOn).fill(today);
      await expectAccessible(page);
      await shot(page, "refund-errors", info.project.name, colorScheme);

      await page.getByLabel(m.fields.amount).fill("30.00");
      await page.getByRole("radio", { name: m.methods.check }).focus();
      await page.keyboard.press("Space");
      await page.getByLabel(m.fields.reference).fill("2001");
      await page.getByRole("button", { name: m.submit }).click();
      await expect(page.getByRole("alert").filter({ hasText: m.invalid }).getByRole("link", { name: fill(m.errors.tooMuch, { left: "$24.00" }) })).toBeVisible();

      // The dialog names the payer and amount; Cancel sends nothing.
      await page.getByLabel(m.fields.amount).fill("10.00");
      await page.getByRole("button", { name: m.submit }).click();
      const dialog = page.getByRole("alertdialog", { name: fill(m.confirmTitle, { amount: "$10.00", payer: name }) });
      await expect(dialog).toBeVisible();
      await expectAccessible(page);
      await shot(page, "refund-confirm", info.project.name, colorScheme);
      await dialog.getByRole("button", { name: m.cancel }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole("button", { name: m.submit }).click();
      await page.getByRole("button", { name: fill(m.confirm, { amount: "$10.00" }) }).click();

      await expect(page).toHaveURL(/\/finance\/payments$/);
      await expect(page.getByRole("status").filter({ hasText: l.refundedTitle })).toContainText(fill(l.refundedText, { amount: "$10.00", payer: name }));
      await expectAccessible(page);
      await shot(page, "refund-done", info.project.name, colorScheme);
      await page.goto("/finance/payments?provider=check&status=partlyRefunded");
      const row = page.getByRole("row", { name: new RegExp(name) });
      await expect(row).toContainText(l.statuses.partlyRefunded);
      await expect(row).toContainText(fill(l.refunded, { amount: "$10.00" }));

      // Back on the refund screen: the earlier refund is listed and less is left.
      await page.goto(`/finance/payments/${id}/refund`);
      await expect(page.getByRole("region", { name: m.earlierTable }).getByRole("row").filter({ hasText: "$10.00" })).toBeVisible();
      await expect(page.getByLabel(m.fields.amount)).toHaveValue("14.00");
    });
  });
}

test("a processor payment is refunded through the processor, so the form asks only for the amount", async ({ page }, info) => {
  const id = await paid(`Jordan ${run}`, "stripe", 3000, 117);
  await signIn(page, await addMember(clubId, "treasurer"));
  await page.goto(`/finance/payments/${id}/refund`);
  await expect(page.getByText(fill(m.processorIntro, { provider: l.providers.stripe }))).toBeVisible();
  await expect(page.getByText("$1.17")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: m.fields.method })).toHaveCount(0);
  await expect(page.getByLabel(m.fields.amount)).toHaveValue("30.00");
  await expectAccessible(page);
  await shot(page, "refund-processor", info.project.name, "light");
});

test("a payment refunded in full offers no form, and no Refund link in the list", async ({ page }, info) => {
  const name = `Riley ${run}`;
  const id = await paid(name, "cash", 1500, 0, true);
  await signIn(page, await addMember(clubId, "treasurer"));
  await page.goto(`/finance/payments/${id}/refund`);
  await expect(page.getByText(m.nothingLeftTitle)).toBeVisible();
  await expect(page.getByRole("button", { name: m.submit })).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, "refund-full", info.project.name, "light");
  await page.goto("/finance/payments?provider=cash&status=refunded");
  await expect(page.getByRole("row", { name: new RegExp(name) }).getByRole("link")).toHaveCount(0);
});

test("someone without finance.post gets a page not found", async ({ page }) => {
  const id = await paid(`Avery ${run}`, "cash", 1500, 0);
  await signIn(page, await addMember(clubId, "membershipManager"));
  const response = await page.goto(`/finance/payments/${id}/refund`);
  expect(response?.status()).toBe(404);
});
