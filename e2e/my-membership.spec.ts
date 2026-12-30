import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, withClub } from "../src/db/index.ts";
import { addHouseholdMember, createHousehold, createMembershipTerm, setRosterPreference, updateMemberRecord } from "../src/lib/membership/index.ts";
import { recordEvent } from "../src/lib/payments/index.ts";
import { addHouseholdKind, addMember, addMembershipType, personIdOf, retireType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// A member's own My membership page (P1-13, docs/specs/my-membership.md, part 2). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.myMembership;
const members = messages.members;
const types: string[] = [];
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

// Types this spec made are retired, so other specs' type lists stay as they were.
test.afterAll(async () => {
  // A type already retired (by a retried worker) needs nothing more.
  for (const id of types) await retireType(clubId, id).catch(() => undefined);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

/** A primary member in a household with a spouse, an active term, a payment and a hidden email; and a stranger with a phone. */
async function seedHousehold(label: string) {
  const typeId = await addMembershipType(clubId, { name: `My Family ${label} ${randomUUID().slice(0, 8)}`, priceCents: 3000, householdAllowed: true });
  types.push(typeId);
  const ruleId = await addHouseholdKind(clubId, typeId, { name: "Spouse", maxMembers: 1, priceCents: 1000, votes: true });
  const email = await addMember(clubId, undefined, `Pat Own ${label}`);
  const primary = await personIdOf(clubId, email);
  const spouse = await personIdOf(clubId, await addMember(clubId, undefined, `Sam Own ${label}`));
  const stranger = await personIdOf(clubId, await addMember(clubId, undefined, `Sol Stranger ${label}`));
  await withClub(clubId, async (tx) => {
    await tx.update(person).set({ phone: "555-0101", address: "1 Sample Street\nPhoenix AZ" }).where(eq(person.id, primary));
    await tx.update(person).set({ phone: "555-0777", address: "7 Stranger Way" }).where(eq(person.id, stranger));
    await updateMemberRecord(tx, "system", primary, { callSign: `N0${randomUUID().replace(/\D/g, "").slice(0, 4)}`, licenseClass: "G" });
    const householdId = await createHousehold(tx, "system", typeId, primary);
    await addHouseholdMember(tx, "system", householdId, spouse, ruleId);
    await createMembershipTerm(tx, "system", { personId: primary, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
    await setRosterPreference(tx, "system", primary, { hideEmail: true });
    await recordEvent(tx, "check", {
      kind: "payment",
      eventId: `evt_${randomUUID()}`,
      type: "sample",
      providerPaymentId: `pay_${randomUUID()}`,
      grossCents: 3000,
      feeCents: 0,
      currency: "USD",
      paidAt: new Date("2026-03-01T19:00:00Z"),
      payerPersonId: primary,
      purposeType: "dues",
      purposeId: null,
    });
  });
  return { email, stranger };
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`my membership, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member sees their own terms, household, contact details, roster privacy and payments, and nobody else's details", async ({ page }, info) => {
      const label = `${info.project.name} ${colorScheme}`;
      const { email } = await seedHousehold(label);
      await signIn(page, email);
      // The menu is a dialog behind a button on a phone.
      if (info.project.name === "phone") await page.getByRole("button", { name: messages.shell.openMenu }).click();
      await page.getByRole("link", { name: messages.nav.myMembership }).click();
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(page).toHaveURL(/\/membership\/me$/);
      await expect(page.getByRole("region", { name: members.terms }).getByText(members.statuses.active)).toBeVisible();
      const household = page.getByRole("region", { name: members.household, exact: true });
      await expect(household.getByText(`Sam Own ${label}`)).toBeVisible();
      await expect(household.getByText(members.primary)).toBeVisible();
      const contact = page.getByRole("region", { name: members.contact });
      await expect(contact.getByText(email)).toBeVisible();
      await expect(contact.getByText("555-0101")).toBeVisible();
      await expect(contact.getByText(members.hiddenFromMembers)).toHaveCount(1);
      await expect(page.getByRole("region", { name: m.preferences })).toContainText(m.fields.email);
      await expect(page.getByRole("region", { name: members.payments }).getByText("$30.00")).toBeVisible();
      // The stranger's details never reach the page.
      const html = await page.content();
      for (const other of ["555-0777", "7 Stranger Way", `Sol Stranger ${label}`]) expect(html, other).not.toContain(other);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/my-membership-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await page.getByRole("link", { name: m.changePrivacy }).click();
      await expect(page).toHaveURL(/\/account\/roster$/);
    });

    test("someone with no terms or household sees the empty states", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, undefined, `Nell New Applicant ${colorScheme}`));
      await page.goto("/membership/me");
      await expect(page.getByText(m.noTerms)).toBeVisible();
      await expect(page.getByRole("region", { name: members.household, exact: true }).getByText(members.noHousehold)).toBeVisible();
      await expect(page.getByText(m.noPayments)).toBeVisible();
      await expect(page.getByText(m.nothingHidden)).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/my-membership-empty-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });
  });
}

