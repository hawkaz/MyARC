import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { and, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { auditEntry, memberChange, person, withClub } from "../src/db/index.ts";
import { addHouseholdMember, createHousehold } from "../src/lib/membership/index.ts";
import { addHouseholdKind, addMember, addMembershipType, personIdOf, retireType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Members change their own details and their household's (P1-13, docs/specs/my-membership.md, part 3).
// The club keeps the default reviewed details (name and call sign); the spec that changes them runs with the branding tests.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.myMembership;
const types: string[] = [];
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

test.afterAll(async () => {
  // A type already retired (by a retried worker) needs nothing more.
  for (const id of types) await retireType(clubId, id).catch(() => undefined);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

const stored = async (id: string) => (await withClub(clubId, (tx) => tx.select({ name: person.name, phone: person.phone }).from(person).where(eq(person.id, id))))[0]!;
const waiting = (id: string) =>
  withClub(clubId, (tx) =>
    tx
      .select({ field: memberChange.field, newValue: memberChange.newValue })
      .from(memberChange)
      .where(and(eq(memberChange.personId, id), eq(memberChange.status, "pending"))),
  );

/** A primary member with a spouse in their household. */
async function household(label: string) {
  const typeId = await addMembershipType(clubId, { name: `Details Family ${label} ${randomUUID().slice(0, 8)}`, householdAllowed: true });
  types.push(typeId);
  const ruleId = await addHouseholdKind(clubId, typeId, { name: "Spouse", maxMembers: 1, priceCents: 0, votes: true });
  const email = await addMember(clubId, undefined, `Pat Details ${label}`);
  const primary = await personIdOf(clubId, email);
  const spouseEmail = await addMember(clubId, undefined, `Sam Details ${label}`);
  const spouse = await personIdOf(clubId, spouseEmail);
  await withClub(clubId, async (tx) => addHouseholdMember(tx, "system", await createHousehold(tx, "system", typeId, primary), spouse, ruleId));
  return { email, primary, spouse, spouseEmail };
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`my details, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member saves a phone at once and sends a new name to the membership manager", async ({ page }, info) => {
      const label = `${info.project.name} ${colorScheme}`;
      const { email, primary } = await household(label);
      await signIn(page, email);
      await page.goto("/membership/me");
      await page.getByRole("link", { name: m.edit }).click();
      await expect(page.getByRole("heading", { level: 1, name: m.editTitle })).toBeVisible();
      await expect(page.getByLabel(m.details.name)).toHaveValue(`Pat Details ${label}`);
      // Name and call sign are checked first, and say so; phone and address don't.
      await expect(page.getByLabel(m.details.name)).toHaveAccessibleDescription(new RegExp(m.reviewedHelp));
      await expect(page.getByLabel(m.details.callSign)).toHaveAccessibleDescription(new RegExp(m.reviewedHelp));
      await expect(page.getByLabel(m.details.phone)).not.toHaveAccessibleDescription(new RegExp(m.reviewedHelp));
      await page.getByLabel(m.details.phone).fill("555-0123");
      await page.getByLabel(m.details.name).fill(`Patricia Details ${label}`);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/my-details-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await page.getByRole("button", { name: m.save }).click();

      const result = page.locator(".ma-alert").filter({ hasText: m.saved });
      await expect(result).toContainText(m.savedChanged.replace("{fields}", "phone"));
      await expect(result).toContainText(m.savedQueued.replace("{fields}", "name"));
      const queued = page.locator(".ma-alert").filter({ hasText: m.waitingTitle });
      await expect(queued).toContainText(`Patricia Details ${label}`);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/my-details-saved-${info.project.name}-${colorScheme}.png`, fullPage: true });
      expect(await stored(primary)).toEqual({ name: `Pat Details ${label}`, phone: "555-0123" });
      expect(await waiting(primary)).toEqual([{ field: "name", newValue: `Patricia Details ${label}` }]);
      // The edit page lists it too, and the name field still shows what is saved.
      await page.getByRole("link", { name: m.edit }).click();
      await expect(page.locator(".ma-alert").filter({ hasText: m.waitingTitle })).toContainText(`Patricia Details ${label}`);
      await expect(page.getByLabel(m.details.name)).toHaveValue(`Pat Details ${label}`);
    });
  });
}

test("a primary member changes their spouse's phone and asks to rename them; the spouse can't change the primary", async ({ page }, info) => {
  const { email, primary, spouse, spouseEmail } = await household(`${info.project.name} spouse`);
  await signIn(page, email);
  await page.goto("/membership/me");
  await page.getByRole("link", { name: m.editOther.replace("{name}", `Sam Details ${info.project.name} spouse`) }).click();
  await page.getByLabel(m.details.phone).fill("555-0145");
  await page.getByLabel(m.details.name).fill(`Samantha Details ${info.project.name}`);
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.locator(".ma-alert").filter({ hasText: m.saved })).toBeVisible();
  expect((await stored(spouse)).phone).toBe("555-0145");
  // The household member's waiting change names them.
  await expect(page.locator(".ma-alert").filter({ hasText: m.waitingTitle })).toContainText(`Sam Details ${info.project.name} spouse · ${m.details.name}: Samantha Details ${info.project.name}`);

  await page.context().clearCookies();
  await signIn(page, spouseEmail);
  expect((await page.goto(`/membership/me/edit?person=${primary}`))!.status()).toBe(404);
});

test("a forged person, or a refused call sign, changes nothing", async ({ page }) => {
  const { email, primary } = await household("forged");
  const stranger = await personIdOf(clubId, await addMember(clubId, undefined, "Sol Forged Stranger"));
  await signIn(page, email);
  expect((await page.goto(`/membership/me/edit?person=${stranger}`))!.status()).toBe(404);

  // Point the form at someone else, as a forged request would.
  await page.goto("/membership/me/edit");
  await page.locator('input[name="personId"]').evaluate((input: HTMLInputElement, id) => (input.value = id), stranger);
  await page.getByLabel(m.details.phone).fill("555-0666");
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.locator(".ma-alert").filter({ hasText: m.failedFix })).toBeVisible();
  // Back on the member's own form; nothing stored, queued or audited for anyone.
  expect(page.url()).not.toContain("person=");
  await expect(page.getByLabel(m.details.name)).toHaveValue("Pat Details forged");
  expect((await stored(stranger)).phone).toBeNull();
  expect(await waiting(stranger)).toEqual([]);
  expect(await waiting(primary)).toEqual([]);
  const audits = await withClub(clubId, (tx) => tx.select({ seq: auditEntry.seq }).from(auditEntry).where(eq(auditEntry.actor, primary)));
  expect(audits).toEqual([]);

  await page.goto("/membership/me/edit");
  await page.getByLabel(m.details.callSign).fill("N0 BAD");
  await page.getByLabel(m.details.phone).fill("555-0999");
  await page.getByRole("button", { name: m.save }).click();
  await expect(page.locator(".ma-error").filter({ hasText: m.errors.callSign.invalid })).toBeVisible();
  await expect(page.getByRole("link", { name: m.errors.callSign.invalid })).toHaveAttribute("href", "#callSign");
  await expect(page.getByText(m.detailsReset)).toBeVisible();
  expect(page.url()).not.toContain("555-0999");
  expect((await stored(primary)).phone).toBeNull();
  expect(await waiting(primary)).toEqual([]);
  await expectAccessible(page);
});
