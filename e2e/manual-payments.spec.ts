import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { manualPayment, membershipTerm, payment, person, withClub } from "../src/db/index.ts";
import { createApplication, createMembershipTerm, getApplication, routeApplication, submitApplication } from "../src/lib/membership/index.ts";
import { addMember, addMembershipType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.manualPayment;
const path = "/finance/payments/record";
// The database outlives a run, so each run's sample people get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();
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

/** An application for a $24 type, waiting for payment. */
async function waitingApplication(name: string): Promise<string> {
  const typeId = await addMembershipType(clubId, { name: `Individual ${name}`, priceCents: 2400, renewalModel: "anniversary" });
  return withClub(clubId, async (tx) => {
    const id = await createApplication(tx, "applicant", { membershipTypeId: typeId, name, email: `applicant-${randomBytes(4).toString("hex")}@example.org` });
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
    return id;
  });
}

/** A member whose $25 anniversary term started on 2026-03-01. */
async function expiringMember(name: string): Promise<string> {
  const typeId = await addMembershipType(clubId, { name: `Family ${name}`, priceCents: 2500, renewalModel: "anniversary" });
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name, email: `member-${randomBytes(4).toString("hex")}@example.org` }).returning({ id: person.id });
    return createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
  });
}

async function choose(page: Page, optionName: RegExp) {
  await page.getByRole("button", { name: new RegExp(m.fields.purpose) }).click();
  await page.getByRole("option", { name: optionName }).click();
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`recording a payment, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the treasurer records a check that completes an application, after fixing what was wrong", async ({ page }, info) => {
      const name = `Pat ${run} ${info.project.name} ${colorScheme}`;
      const id = await waitingApplication(name);
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.getByRole("link", { name: messages.nav.recordPayment, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "record-payment", info.project.name, colorScheme);

      // Nothing chosen and no reference for a check: the summary links to each field.
      await page.getByRole("button", { name: m.record }).click();
      const summary = page.getByRole("alert").filter({ hasText: m.invalid });
      await expect(summary.getByRole("link", { name: m.errors.purpose })).toHaveAttribute("href", "#payment-purpose");
      // No method is chosen for the treasurer; each link moves focus into its field.
      await summary.getByRole("link", { name: m.errors.method }).click();
      await expect(page.getByRole("radio", { name: m.methods.check })).toBeFocused();
      await summary.getByRole("link", { name: m.errors.purpose }).click();
      await expect(page.getByRole("button", { name: new RegExp(m.fields.purpose) })).toBeFocused();
      await expectAccessible(page);
      await shot(page, "record-payment-errors", info.project.name, colorScheme);

      // Choosing the application fills in the payer and the amount due.
      await choose(page, new RegExp(`^Application: ${name},`));
      await expect(page.getByLabel(m.fields.payerName)).toHaveValue(name);
      await expect(page.getByLabel(m.fields.amount)).toHaveValue("24.00");
      await page.getByRole("radio", { name: m.methods.check }).focus();
      await page.keyboard.press("Space");
      await page.getByLabel(m.fields.reference).fill("1042");
      await page.getByRole("button", { name: m.record }).click();
      const done = page.getByRole("status").filter({ hasText: m.effects.waitingForApproval });
      await expect(done).toContainText(`Recorded $24.00 by check from ${name}`);
      await expectAccessible(page);

      expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.status).toBe("waiting_for_approval");
      const [paid] = await withClub(clubId, (tx) => tx.select().from(payment).where(eq(payment.purposeId, id)));
      expect(paid).toMatchObject({ provider: "check", grossCents: 2400, feeCents: 0 });
      const [extra] = await withClub(clubId, (tx) => tx.select().from(manualPayment).where(eq(manualPayment.paymentId, paid!.id)));
      expect(extra).toMatchObject({ payerName: name, reference: "1042" });
      // Paid, it is no longer offered.
      await page.getByRole("button", { name: new RegExp(m.fields.purpose) }).click();
      await expect(page.getByRole("option", { name: new RegExp(`^Application: ${name},`) })).toHaveCount(0);
      await page.keyboard.press("Escape");
    });

    test("the treasurer records cash that renews a member, by keyboard", async ({ page }, info) => {
      const name = `Lee ${run} ${info.project.name} ${colorScheme}`;
      const termId = await expiringMember(name);
      await signIn(page, await addMember(clubId, "treasurer"));
      await page.goto(path);
      // Choosing another member replaces the payer and amount filled in for the first.
      const other = `Kim ${run} ${info.project.name} ${colorScheme}`;
      await waitingApplication(other);
      await page.reload();
      await choose(page, new RegExp(`^Application: ${other},`));
      await expect(page.getByLabel(m.fields.amount)).toHaveValue("24.00");
      await choose(page, new RegExp(`^Renewal: ${name},`));
      await expect(page.getByLabel(m.fields.payerName)).toHaveValue(name);
      await expect(page.getByLabel(m.fields.amount)).toHaveValue("25.00");
      await page.getByRole("radio", { name: m.methods.check }).focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio", { name: m.methods.cash })).toBeChecked();
      await page.getByLabel(m.fields.amount).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: m.effects.renewed })).toContainText(`Recorded $25.00 in cash from ${name}`);
      const [old] = await withClub(clubId, (tx) => tx.select({ personId: membershipTerm.personId }).from(membershipTerm).where(eq(membershipTerm.id, termId)));
      const terms = await withClub(clubId, (tx) => tx.select({ start: membershipTerm.startDate, status: membershipTerm.status }).from(membershipTerm).where(eq(membershipTerm.personId, old!.personId)));
      expect(terms.map((t) => t.start).sort()).toEqual(["2026-03-01", "2027-03-01"]);
    });
  });
}

test("a member without finance.post gets not found, and no menu item", async ({ page }) => {
  await signIn(page, await addMember(clubId));
  await expect(page.getByRole("link", { name: messages.nav.recordPayment, includeHidden: true })).toHaveCount(0);
  expect((await page.goto(path))?.status()).toBe(404);
});
