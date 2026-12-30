import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addFccLicense, addHouseholdKind, addMembershipType, applicationsFrom, householdMembersOf, seedClub } from "./support/seed.ts";

// Household members on the join form (docs/specs/application-household-members.md). Sample data only.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.join;
const escaped = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);
const run = randomBytes(2).toString("hex").toUpperCase();
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await addFccLicense("N0HH", "Sam Sample", "T", "2033-01-31");
});

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}
const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });
const continueButton = (page: Page) => page.getByRole("button", { name: j.continue });
const total = (page: Page, amount: string) => page.getByText(fill(j.total, { amount }));
const member = (page: Page, number: number) => page.getByRole("group", { name: fill(j.householdMember, { number: String(number) }) });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join page household members, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an applicant adds household members, and the total includes them", async ({ page }, info) => {
      const typeName = `Family ${run} ${info.project.name} ${colorScheme}`;
      const typeId = await addMembershipType(clubId, { name: typeName, priceCents: 3000, householdAllowed: true });
      await addHouseholdKind(clubId, typeId, { name: "Spouse or partner", maxMembers: 1, priceCents: 1000, votes: true });
      await addHouseholdKind(clubId, typeId, { name: "Child", maxMembers: 2, priceCents: 500, votes: false });
      const email = `family-${run}-${info.project.name}-${colorScheme}@example.org`.toLowerCase();
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(colorScheme === "light" ? 70 : 80) + (info.project.name === "phone" ? 1 : 0)}` });
      await page.goto("/join");
      await page.waitForLoadState("networkidle");
      await expect(async () => {
        await page.locator(".ma-radio", { hasText: typeName }).click();
        await expect(page.getByText(fill(j.progress, { step: "1", total: "4" }))).toBeVisible({ timeout: 1000 });
      }).toPass();
      await continueButton(page).click();
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Sample");
      await page.getByRole("textbox", { name: j.email }).fill(email);
      await continueButton(page).click();

      // The step starts empty, with the main applicant's price as the total.
      await expect(page.getByRole("heading", { level: 1, name: j.steps.household })).toBeFocused();
      await expect(page.getByText(j.householdEmpty)).toBeVisible();
      await expect(total(page, "$30.00")).toBeVisible();
      await expectAccessible(page);

      // Add one: focus moves to it; a member needs a name.
      await page.getByRole("button", { name: j.householdAdd }).press("Enter");
      await expect(member(page, 1).getByText(fill(j.householdMember, { number: "1" }))).toBeFocused();
      await continueButton(page).click();
      await expect(member(page, 1).getByRole("textbox", { name: j.name, exact: true })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("alert").getByText(j.errors.householdName)).toBeVisible();
      await expectAccessible(page);

      // The call sign fills in their details; each kind says its price and whether it votes.
      await member(page, 1).getByRole("textbox", { name: j.callSign }).fill("n0hh");
      await page.keyboard.press("Tab");
      await expect(member(page, 1).getByRole("status").getByText(fill(j.householdLookupFound, { callSign: "N0HH" }))).toBeVisible();
      await expect(member(page, 1).getByRole("textbox", { name: j.name, exact: true })).toHaveValue("Sam Sample");
      await expect(member(page, 1).getByRole("textbox", { name: j.licenseExpiresOn })).toHaveValue("2033-01-31");
      const spouse = member(page, 1).getByRole("radio", { name: /^Spouse or partner/ });
      await expect(spouse).toHaveAccessibleName("Spouse or partner $10.00 each, up to 1. Can vote.");
      await member(page, 1).locator(".ma-radio", { hasText: "Spouse or partner" }).click();
      await expect(total(page, "$40.00")).toBeVisible();

      // Two children reach the rules' limit of three; removing one brings the add button back.
      for (const [number, name] of [
        [2, "Alex Sample"],
        [3, "Jo Sample"],
      ] as const) {
        await page.getByRole("button", { name: j.householdAdd }).click();
        await member(page, number).getByRole("textbox", { name: j.name, exact: true }).fill(name);
      }
      await expect(member(page, 2).getByRole("radio", { name: /^Child/ })).toBeChecked();
      await expect(total(page, "$50.00")).toBeVisible();
      await expect(page.getByRole("button", { name: j.householdAdd })).toHaveCount(0);
      await expect(page.getByText(fill(j.householdLimit, { max: "3" }))).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-household", info.project.name, colorScheme);
      await page.getByRole("button", { name: fill(j.householdRemoveLabel, { number: "3", name: "Jo Sample" }) }).click();
      await expect(page.getByRole("button", { name: j.householdAdd })).toBeFocused();
      await expect(total(page, "$45.00")).toBeVisible();
      await continueButton(page).click();

      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.getByText("Sam Sample, Spouse or partner, N0HH")).toBeVisible();
      await expect(page.getByText("Alex Sample, Child")).toBeVisible();
      await expect(total(page, "$45.00")).toBeVisible();
      await expectAccessible(page);
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: j.send }).click();

      await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeFocused();
      await expect(page.getByText(fill(j.sentPay, { amount: "$45.00" }))).toBeVisible();
      const [stored] = await applicationsFrom(clubId, email);
      expect(stored).toMatchObject({ status: "waiting_for_payment", priceCents: 4500 });
      const members = await householdMembersOf(clubId, stored!.id);
      expect(members.map((m) => [m.name, m.callSign, m.licenseClass, m.licenseLookup])).toEqual([
        ["Sam Sample", "N0HH", "Technician", "found"],
        ["Alex Sample", null, null, null],
      ]);
    });
  });
}

test("household errors show at their fields and in the summary, and the total is prorated as the server prices it", async ({ page }, info) => {
  // Monthly proration of a calendar year: the page's total for today must be what the server charges.
  const typeName = `Prorated ${run} ${info.project.name}`;
  const typeId = await addMembershipType(clubId, { name: typeName, priceCents: 1200, proration: "monthly", householdAllowed: true });
  await addHouseholdKind(clubId, typeId, { name: "Spouse or partner", maxMembers: 1, priceCents: 600, votes: true });
  await addHouseholdKind(clubId, typeId, { name: "Child", maxMembers: 2, priceCents: 0, votes: false });
  const email = `prorated-${run}-${info.project.name}@example.org`.toLowerCase();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name === "phone" ? 91 : 90}` });
  await page.goto("/join");
  await page.waitForLoadState("networkidle");
  await expect(async () => {
    await page.locator(".ma-radio", { hasText: typeName }).click();
    await expect(page.getByText(fill(j.progress, { step: "1", total: "4" }))).toBeVisible({ timeout: 1000 });
  }).toPass();
  await continueButton(page).click();
  await page.getByRole("textbox", { name: j.callSign }).fill("N0HH");
  await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Sample");
  await page.getByRole("textbox", { name: j.email }).fill(email);
  await continueButton(page).click();
  await expect(page.getByRole("heading", { level: 1, name: j.steps.household })).toBeFocused();

  // By keyboard: two members, both chosen as the kind that allows one.
  for (const [number, name, callSign] of [
    [1, "Sam Sample", "N9NONE"],
    [2, "Alex Sample", "N0HH"],
  ] as const) {
    await page.getByRole("button", { name: j.householdAdd }).press("Enter");
    const group = member(page, number);
    await group.getByRole("radio", { name: /^Child/ }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(group.getByRole("radio", { name: /^Spouse or partner/ })).toBeChecked();
    await group.getByRole("textbox", { name: j.name, exact: true }).fill(name);
    await group.getByRole("textbox", { name: j.callSign }).fill(callSign);
  }
  await page.keyboard.press("Tab");
  // The lookup says when a member's call sign isn't on file.
  await expect(member(page, 1).getByRole("status").getByText(fill(j.lookupNotFound, { callSign: "N9NONE" }))).toBeVisible();
  // Alex's name was typed before the lookup, so only the empty license details are filled.
  await expect(member(page, 2).getByRole("status").getByText(fill(j.householdLookupFound, { callSign: "N0HH" }))).toBeVisible();
  await expect(member(page, 2).getByRole("textbox", { name: j.licenseExpiresOn })).toHaveValue("2033-01-31");
  await expect(member(page, 2).getByRole("textbox", { name: j.name, exact: true })).toHaveValue("Alex Sample");
  await continueButton(page).press("Enter");
  await expect(member(page, 2).getByRole("radiogroup")).toHaveAttribute("aria-invalid", "true");
  const fullLink = page.getByRole("link", { name: new RegExp(j.errors.householdFull.slice(0, 30)) });
  await fullLink.press("Enter");
  // The summary link moves focus to the member's first kind, which the applicant chooses.
  await expect(member(page, 2).getByRole("radio", { name: /^Child/ })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(member(page, 2).getByRole("radio", { name: /^Child/ })).toBeChecked();
  const shown = await page.getByText(new RegExp(escaped(j.total.replace("{amount}", "")).source)).textContent();
  await continueButton(page).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: j.send }).press("Enter");

  // The server refuses the call sign Alex shares with the main applicant, at Alex's field.
  await expect(page.getByRole("heading", { level: 1, name: j.steps.household })).toBeVisible();
  await expect(member(page, 2).getByRole("textbox", { name: j.callSign })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert").getByText(j.errors.householdDuplicate)).toBeVisible();
  await expectAccessible(page);
  await member(page, 2).getByRole("textbox", { name: j.callSign }).fill("");
  await continueButton(page).press("Enter");
  await page.getByRole("button", { name: j.send }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeFocused();
  const [stored] = await applicationsFrom(clubId, email);
  const cents = Number(shown!.replace(/[^0-9]/g, ""));
  expect(stored!.priceCents).toBe(cents);
  // Prorated: less than the full 1200 + 600 unless the year has just begun.
  expect(stored!.priceCents! % 150).toBe(0);
});
