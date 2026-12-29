import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import {
  createApplication,
  createHouseholdRule,
  createMembershipType,
  getApplication,
  listApplicationHouseholdMembers,
  routeApplication,
  submitApplication,
  updateMemberRecord,
  updateMembershipType,
} from "../src/lib/membership/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// Household members in the approvals queue (docs/specs/application-household-members.md). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const a = messages.approvals;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);
const run = randomBytes(2).toString("hex").toUpperCase();
const callSign = () => `N0${randomBytes(3).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase().slice(0, 4)}`;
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

/** A free family application with a spouse (call sign not on file) and a child, waiting for approval. */
async function seedFamily(name: string) {
  const spouseSign = callSign();
  const id = await withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Family ${name}`,
      priceCents: 0,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: true,
    });
    const spouse = await createHouseholdRule(tx, "system", typeId, { name: "Spouse or partner", maxMembers: 1, priceCents: 0, votes: true });
    const child = await createHouseholdRule(tx, "system", typeId, { name: "Child", maxMembers: 2, priceCents: 0, votes: false });
    const created = await createApplication(tx, "applicant", {
      membershipTypeId: typeId,
      name,
      email: `family-${randomBytes(4).toString("hex")}@example.org`,
      callSign: callSign(),
      licenseLookup: "found",
      householdMembers: [
        { householdRuleId: spouse, name: `Sam ${name}`, callSign: spouseSign, licenseClass: "Technician", licenseExpiresOn: "2033-01-31", licenseLookup: "not_found" },
        { householdRuleId: child, name: `Alex ${name}` },
      ],
    });
    await submitApplication(tx, "applicant", created);
    await routeApplication(tx, "applicant", created);
    return created;
  });
  return { id, spouseSign };
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`approvals with household members, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the queue counts household members, the application lists them, and approval links each to their member page", async ({ page }, info) => {
      const name = `Family ${run} ${info.project.name} ${colorScheme}`;
      const { id, spouseSign } = await seedFamily(name);
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto("/membership/approvals");
      await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("2 household members");

      await page.getByRole("link", { name, exact: true }).click();
      const household = page.getByRole("region", { name: a.householdMembers });
      await expect(household.getByRole("heading", { level: 3 })).toHaveText([`Sam ${name}`, `Alex ${name}`]);
      await expect(household.getByRole("definition").filter({ hasText: "Spouse or partner" })).toBeVisible();
      await expect(household.getByRole("definition").filter({ hasText: spouseSign })).toContainText(a.notFound);
      await expect(household.getByRole("definition").filter({ hasText: "Jan 31, 2033" })).toBeVisible();
      await expect(household.getByRole("definition").filter({ hasText: /^Technician$/ })).toBeVisible();
      await expect(household.getByRole("definition").filter({ hasText: a.noCallSign })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "approval-household", info.project.name, colorScheme);

      await expect(page.getByText(/^Creates the member and 2 household members/)).toBeVisible();
      await page.getByRole("button", { name: a.approve }).press("Enter");
      await expect(page.getByText(a.saved.approve)).toBeVisible();
      await expect(page.getByText(/The records of the member and 2 household members have been created/)).toBeVisible();
      const members = await withClub(clubId, (tx) => listApplicationHouseholdMembers(tx, id));
      for (const member of members) {
        await expect(household.getByRole("link", { name: member.name })).toHaveAttribute("href", `/membership/members/${member.personId}`);
      }
      // Once decided, the FCC note goes, as for the main applicant.
      await expect(household.getByText(a.notFound)).toHaveCount(0);
      await expectAccessible(page);
      // By keyboard: the first member's link opens their member page.
      await household.getByRole("link", { name: members[0]!.name }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/membership/members/${members[0]!.personId}$`));
    });
  });
}

test("approval refuses a household member's call sign on file and says nothing was changed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const { id, spouseSign } = await seedFamily(`Taken ${run}`);
  const holder = await personIdOf(clubId, await addMember(clubId, undefined, `Holder ${run}`));
  await withClub(clubId, (tx) => updateMemberRecord(tx, "system", holder, { callSign: spouseSign }));
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/membership/approvals/${id}`);
  await page.getByRole("button", { name: a.approve }).click();
  const refusal = page.getByRole("alert").filter({ hasText: a.failedTitle });
  await expect(refusal).toContainText(fill(a.errors.householdMembers.callSign.taken, { callSign: spouseSign, name: `Sam Taken ${run}` }));
  // The refusal links to the household member it is about.
  await expect(refusal.getByRole("link")).toHaveAttribute("href", "#household-member-0");
  expect((await withClub(clubId, (tx) => getApplication(tx, id)))!.status).toBe("waiting_for_approval");
  await expect(page.getByRole("heading", { level: 1, name: fill(a.pageTitle, { name: `Taken ${run}` }) })).toBeVisible();

  // A type that stopped allowing household members after the application was sent.
  const closed = await seedFamily(`Closed ${run}`);
  const app = (await withClub(clubId, (tx) => getApplication(tx, closed.id)))!;
  await withClub(clubId, (tx) => updateMembershipType(tx, "system", app.membershipTypeId, { householdAllowed: false }));
  await page.goto(`/membership/approvals/${closed.id}`);
  await page.getByRole("button", { name: a.approve }).click();
  await expect(page.getByRole("alert").filter({ hasText: a.failedTitle })).toContainText(a.errors.householdMembers.notAllowed);
  expect((await withClub(clubId, (tx) => getApplication(tx, closed.id)))!.status).toBe("waiting_for_approval");
});
