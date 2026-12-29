import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { addApplicationQuestion, addFccLicense, addMembershipType, applicationsFrom, clubNameOf, retireType, seedClub } from "./support/seed.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const j = messages.join;
const escaped = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
let clubName: string;
// The database outlives a run, so each run's sample types and addresses get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  clubName = await clubNameOf(clubId);
  // Made-up licenses only: N0CALL is the project's sample call sign.
  await addFccLicense("N0CALL", "Pat Q Sample", "G", "2034-05-01");
});

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project}-${theme}.png`, fullPage: true });

const continueButton = (page: Page) => page.getByRole("button", { name: j.continue });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a visitor applies by keyboard alone", async ({ page }, info) => {
      const typeName = `Join ${run} ${info.project.name} ${colorScheme}`;
      await addMembershipType(clubId, { name: typeName, priceCents: 2500, eligibilityNotes: "Anyone interested in radio." });
      await addMembershipType(clubId, { name: `${typeName} retired`, retired: true });
      // A second type on offer, so none is chosen for the applicant (a lone type is).
      await addMembershipType(clubId, { name: `${typeName} other` });
      const email = `join-${run}-${info.project.name}-${colorScheme}@example.org`.toLowerCase();
      // Each test has its own address, so the per-address limit never counts another test's applications.
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(colorScheme === "light" ? 10 : 20) + (info.project.name === "phone" ? 1 : 0)}` });

      await page.goto("/join");
      // The form is a client component: wait until it can take a press.
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveTitle(fill(j.pageTitle, { clubName }));
      // The club's branding, as on the sign-in page.
      await expect(page.getByRole("banner").getByText(clubName)).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: j.steps.type })).toBeVisible();
      // Three steps, or more when some type on offer asks questions or takes household members (other tests add them).
      await expect(page.getByText(new RegExp(fill(j.progress, { step: "1", total: "[345]" })))).toBeVisible();

      // Continue without a choice: the summary and the group name the problem. The first page of
      // a fresh server can still be hydrating, so the press is tried again until the form takes it.
      await expect(async () => {
        await continueButton(page).press("Enter");
        await expect(page.getByRole("alert").getByText(j.errors.type)).toBeVisible({ timeout: 1000 });
      }).toPass();
      await expect(page.getByRole("radiogroup", { name: j.type })).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);

      // Each offered type shows its price, term and who can apply; a retired one isn't listed.
      const option = page.getByRole("radio", { name: new RegExp(`^${escaped(typeName).source} \\$25`) });
      await expect(option).toHaveAccessibleName(`${typeName} $25.00. Calendar year. Who can apply: Anyone interested in radio.`);
      await expect(page.getByRole("radio", { name: escaped(`${typeName} retired`) })).toHaveCount(0);
      // By keyboard alone: Tab into the group, arrow to the type.
      await continueButton(page).focus();
      await page.keyboard.press("Shift+Tab");
      for (let i = 0; i < 100 && !(await option.isChecked()); i++) await page.keyboard.press("ArrowDown");
      await expect(option).toBeChecked();
      await expect(page.getByRole("radiogroup", { name: j.type })).not.toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await shot(page, "join-type", info.project.name, colorScheme);
      await continueButton(page).press("Enter");

      // Details: errors next to their fields, then fixed. Nothing asks for a date of birth.
      await expect(page.getByRole("heading", { level: 1, name: j.steps.details })).toBeFocused();
      await expect(page.getByText(/birth/i)).toHaveCount(0);
      await page.getByRole("textbox", { name: j.callSign }).fill("n0 call");
      await continueButton(page).press("Enter");
      await expect(page.getByRole("textbox", { name: j.callSign })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("textbox", { name: j.name, exact: true })).toHaveAttribute("aria-invalid", "true");
      await expectAccessible(page);
      await page.getByRole("textbox", { name: j.callSign }).fill("n0call");
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Sample");
      await page.getByRole("textbox", { name: j.email }).fill(email);
      await page.getByRole("textbox", { name: j.licenseExpiresOn }).fill("2034-05-01");
      // The license class by keyboard: open the list, pick General.
      await page.getByRole("button", { name: escaped(j.licenseClass) }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: "General" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: escaped(j.licenseClass) })).toContainText("General");
      await expectAccessible(page);
      await shot(page, "join-details", info.project.name, colorScheme);
      await continueButton(page).press("Enter");

      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.locator("dd.ma-callsign")).toHaveText("N0CALL");
      await expect(page.getByText("May 1, 2034")).toBeVisible();
      // Change a detail, and Continue goes straight back to Check your answers.
      await page.getByRole("button", { name: fill(j.changeLabel, { field: j.name }) }).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: j.steps.details })).toBeFocused();
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Pat Q Sample");
      await continueButton(page).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.getByText("Pat Q Sample")).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-check", info.project.name, colorScheme);
      // A person takes a few seconds; the spam check refuses a form sent faster than that.
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: j.send }).press("Enter");

      await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeFocused();
      await expect(page.getByText(fill(j.sentEmail, { email }))).toBeVisible();
      // The type has a fee, so the confirmation links to the status page to pay.
      await expect(page.getByText(fill(j.sentPay, { amount: "$25.00" }))).toBeVisible();
      await expect(page.getByRole("link", { name: j.sentPayLink.replace("{amount}", "$25.00") })).toHaveAttribute("href", /^\/join\/status\/[0-9a-f-]+\?key=/);
      await expectAccessible(page);
      await shot(page, "join-sent", info.project.name, colorScheme);
      // The server looked the call sign up for the approver's note, whatever the browser sent.
      const [stored] = await applicationsFrom(clubId, email);
      expect(stored).toMatchObject({ name: "Pat Q Sample", callSign: "N0CALL", licenseClass: "General", licenseLookup: "found", status: "waiting_for_payment", priceCents: 2500 });
    });
  });
}

const question = "How did you hear about the club?";

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`join page lookup and questions, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the call sign fills in the license, and the club's question is asked", async ({ page }, info) => {
      const typeName = `Ask ${run} ${info.project.name} ${colorScheme}`;
      const typeId = await addMembershipType(clubId, { name: typeName });
      await addApplicationQuestion(clubId, typeId, question);
      await addApplicationQuestion(clubId, typeId, "Do you have a radio?", { kind: "yes_no", required: false });
      await addApplicationQuestion(clubId, typeId, "When were you first licensed?", { kind: "date" });
      const email = `ask-${run}-${info.project.name}-${colorScheme}@example.org`.toLowerCase();
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(colorScheme === "light" ? 40 : 50) + (info.project.name === "phone" ? 1 : 0)}` });
      await page.goto("/join");
      await page.waitForLoadState("networkidle");
      await page.locator(".ma-radio", { hasText: typeName }).click();
      await expect(page.getByText(fill(j.progress, { step: "1", total: "4" }))).toBeVisible();
      await continueButton(page).press("Enter");

      // Leaving the call sign field fills in the empty details and says so.
      await page.getByRole("textbox", { name: j.callSign }).fill("n0call");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("status").getByText(fill(j.lookupFound, { callSign: "N0CALL" }))).toBeVisible();
      await expect(page.getByRole("textbox", { name: j.name, exact: true })).toHaveValue("Pat Q Sample");
      await expect(page.getByRole("textbox", { name: j.licenseExpiresOn })).toHaveValue("2034-05-01");
      await expect(page.getByRole("button", { name: escaped(j.licenseClass) })).toContainText("General");
      await page.getByRole("textbox", { name: j.email }).fill(email);
      await expectAccessible(page);
      await shot(page, "join-lookup", info.project.name, colorScheme);
      await continueButton(page).press("Enter");

      // The club's question is required.
      await expect(page.getByRole("heading", { level: 1, name: j.steps.questions })).toBeFocused();
      await continueButton(page).press("Enter");
      await expect(page.getByRole("textbox", { name: question })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("alert").getByText(j.errors.answerRequired).first()).toBeVisible();
      await expectAccessible(page);
      await shot(page, "join-questions", info.project.name, colorScheme);
      await page.getByRole("textbox", { name: question }).fill("A friend at a hamfest");
      // An optional question says so; a date the browser can't refuse goes to the server.
      await expect(page.getByRole("button", { name: /Do you have a radio\?/ })).toHaveAccessibleDescription(j.optionalHelp);
      await page.getByRole("textbox", { name: "When were you first licensed?" }).fill("2030-02-31");
      await continueButton(page).press("Enter");

      await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeFocused();
      await expect(page.getByText("A friend at a hamfest")).toBeVisible();
      await expect(page.getByText(j.notGiven).last()).toBeVisible();
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: j.send }).press("Enter");
      // The server refuses the date; the form goes back to the question with the message next to it.
      await expect(page.getByRole("heading", { level: 1, name: j.steps.questions })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "When were you first licensed?" })).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("alert").getByText(j.errors.answerDate)).toBeVisible();
      await page.getByRole("textbox", { name: "When were you first licensed?" }).fill("2015-06-01");
      await continueButton(page).press("Enter");
      await expect(page.getByText("Jun 1, 2015")).toBeVisible();
      await page.getByRole("button", { name: j.send }).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeFocused();
      const [stored] = await applicationsFrom(clubId, email);
      expect(stored).toMatchObject({ name: "Pat Q Sample", licenseClass: "General", licenseExpiresOn: "2034-05-01", licenseLookup: "found" });
      expect(Object.values(stored!.answers).sort()).toEqual(["2015-06-01", "A friend at a hamfest"]);
    });
  });
}

test("the lookup leaves typed details alone, and an unknown call sign is accepted with a note", async ({ page }, info) => {
  const typeName = `Unknown ${run} ${info.project.name}`;
  await addMembershipType(clubId, { name: typeName });
  const email = `unknown-${run}-${info.project.name}@example.org`.toLowerCase();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name === "phone" ? 61 : 60}` });
  await page.goto("/join");
  await page.waitForLoadState("networkidle");
  await page.locator(".ma-radio", { hasText: typeName }).click();
  await continueButton(page).click();
  const name = page.getByRole("textbox", { name: j.name, exact: true });
  await name.fill("Sam Sample");
  await page.getByRole("textbox", { name: j.callSign }).fill("N0CALL");
  await name.focus();
  // The empty fields are filled; the name the applicant typed stays.
  await expect(page.getByRole("status").getByText(fill(j.lookupFound, { callSign: "N0CALL" }))).toBeVisible();
  await expect(name).toHaveValue("Sam Sample");
  await expect(page.getByRole("textbox", { name: j.licenseExpiresOn })).toHaveValue("2034-05-01");
  // With nothing left empty, it says the details are kept as typed.
  await page.getByRole("textbox", { name: j.callSign }).fill("N0CALL");
  await page.getByRole("textbox", { name: j.callSign }).focus();
  await name.focus();
  await expect(page.getByRole("status").getByText(fill(j.lookupFoundKept, { callSign: "N0CALL" }))).toBeVisible();

  await page.getByRole("textbox", { name: j.licenseExpiresOn }).fill("");
  // Changing the call sign clears the old note until the field is left again.
  await page.getByRole("textbox", { name: j.callSign }).fill("N0NONE");
  await expect(page.getByRole("status")).toHaveText("");
  await name.focus();
  await expect(page.getByRole("status").getByText(fill(j.lookupNotFound, { callSign: "N0NONE" }))).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("textbox", { name: j.email }).fill(email);
  await continueButton(page).click();
  await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeVisible();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: j.send }).click();
  await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeVisible();
  const [stored] = await applicationsFrom(clubId, email);
  expect(stored).toMatchObject({ callSign: "N0NONE", licenseLookup: "not_found", status: "waiting_for_approval", name: "Sam Sample" });
});

test.describe("join page failures", () => {
  // Walks to Check your answers for a new free type; returns the type's ID and the applicant's email.
  async function toCheck(page: Page, label: string, ip: string) {
    const typeName = `Fail ${run} ${label}`;
    const typeId = await addMembershipType(clubId, { name: typeName });
    const email = `fail-${run}-${label}@example.org`.toLowerCase().replace(/\s+/g, "-");
    await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });
    await page.goto("/join");
    await page.waitForLoadState("networkidle");
    await page.getByRole("radio", { name: new RegExp(`^${escaped(typeName).source} Free`) }).check({ force: true });
    await continueButton(page).click();
    // The summary links to each field with a problem.
    await continueButton(page).click();
    await page.getByRole("alert").getByRole("link", { name: `${j.name}: ${j.errors.name}` }).click();
    await expect(page.getByRole("textbox", { name: j.name, exact: true })).toBeFocused();
    await page.getByRole("textbox", { name: j.name, exact: true }).fill("Sam Sample");
    await page.getByRole("textbox", { name: j.email }).fill(email);
    await continueButton(page).click();
    await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeVisible();
    await page.waitForTimeout(3000);
    return { typeId, email };
  }

  test("a lost connection says so and keeps the answers; sending again works", async ({ page }, info) => {
    const { email } = await toCheck(page, `network ${info.project.name}`, `198.51.100.${info.project.name === "phone" ? 71 : 70}`);
    // Server actions post to the page itself.
    await page.route("**/join", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByRole("button", { name: j.send }).click();
    await expect(page.getByRole("alert").getByText(j.failed.network)).toBeVisible();
    await expect(page.getByRole("alert").locator("..")).toBeFocused();
    await expect(page.getByText(email)).toBeVisible();
    await expectAccessible(page);
    await shot(page, "join-failed", info.project.name, "light");
    await page.unroute("**/join");
    await page.getByRole("button", { name: j.send }).click();
    await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeVisible();
  });

  test("a type retired after the page loaded says to load the page again, and nothing is stored", async ({ page }, info) => {
    const { typeId, email } = await toCheck(page, `retired ${info.project.name}`, `198.51.100.${info.project.name === "phone" ? 81 : 80}`);
    await retireType(clubId, typeId);
    await page.getByRole("button", { name: j.send }).click();
    await expect(page.getByRole("alert").getByText(j.failed.retired)).toBeVisible();
    // Sending again can't help: the summary offers to load the page again instead.
    await expect(page.getByRole("button", { name: j.send })).toHaveCount(0);
    await expect(page.getByRole("alert").getByRole("link", { name: j.reload })).toHaveAttribute("href", "/join");
    await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeVisible();
    expect(await applicationsFrom(clubId, email)).toEqual([]);
  });

  test("a failed lookup says so, and the applicant can go on", async ({ page }, info) => {
    const typeName = `Fail ${run} lookup ${info.project.name}`;
    await addMembershipType(clubId, { name: typeName });
    await page.goto("/join");
    await page.waitForLoadState("networkidle");
    await page.locator(".ma-radio", { hasText: typeName }).click();
    await continueButton(page).click();
    await page.route("**/join", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByRole("textbox", { name: j.callSign }).fill("N0CALL");
    await page.getByRole("textbox", { name: j.name, exact: true }).focus();
    await expect(page.getByRole("status").getByText(j.lookupFailed)).toBeVisible();
    await expect(page.getByRole("textbox", { name: j.name, exact: true })).toHaveValue("");
    await expectAccessible(page);
  });

  test("changing to a type with a required question goes to the questions before the check page", async ({ page }, info) => {
    const label = `change ${info.project.name}`;
    const asking = await addMembershipType(clubId, { name: `Fail ${run} ${label} asking` });
    await addApplicationQuestion(clubId, asking, question);
    await toCheck(page, label, `198.51.100.${info.project.name === "phone" ? 101 : 100}`);
    await page.getByRole("button", { name: fill(j.changeLabel, { field: j.type }) }).click();
    await page.locator(".ma-radio", { hasText: `Fail ${run} ${label} asking` }).click();
    await continueButton(page).click();
    await expect(page.getByRole("heading", { level: 1, name: j.steps.questions })).toBeVisible();
    await page.getByRole("textbox", { name: question }).fill("A club newsletter");
    await continueButton(page).click();
    await expect(page.getByRole("heading", { level: 1, name: j.steps.check })).toBeVisible();
    await expect(page.getByText("A club newsletter")).toBeVisible();
  });

  test("a filled hidden field gets the confirmation, and nothing is stored", async ({ page }, info) => {
    const { email } = await toCheck(page, `trap ${info.project.name}`, `198.51.100.${info.project.name === "phone" ? 91 : 90}`);
    await page.locator('input[name="website"]').fill("https://spam.example", { force: true });
    await page.getByRole("button", { name: j.send }).click();
    await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeVisible();
    expect(await applicationsFrom(clubId, email)).toEqual([]);
  });
});
