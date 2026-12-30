import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import messages from "../messages/en-US.json" with { type: "json" };
import { application, auditEntry, withClub, youthConsent } from "../src/db/index.ts";
import { retireMembershipType } from "../src/lib/membership/index.ts";
import { createConsentRequest, giveConsent } from "../src/lib/membership/youth.ts";
import { setSetting } from "../src/lib/settings/index.ts";
import { addMembershipType, clubNameOf, dbToday, seedClub } from "./support/seed.ts";

// The guardian's consent link (P1-20, docs/specs/youth-consent.md, part 4). It switches youth
// membership on for the whole club, so it runs in the one-worker branding projects and switches it
// off again. Sample data only.
test.describe.configure({ mode: "serial" });
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const c = messages.youthConsent;
const j = messages.join;
let clubId: string;
let typeId: string;
let typeName: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  typeName = `Youth consent test ${Date.now()}`;
  typeId = await addMembershipType(clubId, { name: typeName });
  await setSetting(clubId, "membership.youth", true);
});
test.afterAll(async () => {
  await setSetting(clubId, "membership.youth", false);
  await withClub(clubId, (tx) => retireMembershipType(tx, "system", typeId));
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}
const shot = (page: Page, screen: string, project: string, theme: string) =>
  page.screenshot({ path: `screenshots/${screen}-${project.replace("-branding", "")}-${theme}.png`, fullPage: true });
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

async function request(guardianEmail: string) {
  const today = await dbToday(clubId);
  const dateOfBirth = `${Number(today.slice(0, 4)) - 10}-01-15`;
  return withClub(clubId, (tx) => createConsentRequest(tx, { dateOfBirth, guardianName: "Sam Sample", guardianEmail }));
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`consent page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a guardian reads the notice, gives consent by keyboard, and the application is sent with it", async ({ page }, info) => {
      const guardianEmail = `consent-${info.project.name}-${colorScheme}-${Date.now()}@example.org`;
      const { id, token } = await request(guardianEmail);
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name.startsWith("phone") ? 131 : 130}` });
      await page.goto(`/join/consent/${token}`);
      await expect(page.getByRole("heading", { level: 1, name: c.title })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: c.collectedTitle })).toBeVisible();
      // Opening the link records nothing.
      expect((await withClub(clubId, (tx) => tx.select().from(youthConsent).where(eq(youthConsent.id, id))))[0]!.consentedAt).toBeNull();
      await expectAccessible(page);
      await shot(page, "youth-consent", info.project.name, colorScheme);

      // Give consent needs the box ticked.
      await page.getByRole("button", { name: c.give }).click();
      await expect(page.getByRole("alert").getByText(c.unticked)).toBeVisible();
      await expectAccessible(page);
      const box = page.getByRole("checkbox", { name: fill(c.confirm, { clubName: await clubNameOf(clubId) }) });
      await box.focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: c.give })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").getByText(c.given)).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: j.steps.type })).toBeVisible();
      await expectAccessible(page);
      await shot(page, "youth-consent-given", info.project.name, colorScheme);
      const [consent] = await withClub(clubId, (tx) => tx.select().from(youthConsent).where(eq(youthConsent.id, id)));
      expect(consent!.consentedAt).toBeInstanceOf(Date);
      const audit = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, id)).orderBy(auditEntry.seq));
      expect(audit.map((entry) => [entry.actor, entry.action])).toEqual([
        ["applicant", "youthConsent.request"],
        ["guardian", "youthConsent.give"],
      ]);

      // The rest of the application, then the link is used up.
      await page.locator(".ma-radio", { hasText: typeName }).click();
      await page.getByRole("button", { name: j.continue }).click();
      await page.getByRole("textbox", { name: j.name, exact: true }).fill("Kim Sample");
      await page.getByRole("textbox", { name: j.email }).fill(guardianEmail);
      await page.getByRole("button", { name: j.continue }).click();
      await page.waitForTimeout(3000);
      await page.getByRole("button", { name: j.send }).click();
      await expect(page.getByRole("heading", { level: 1, name: j.sentTitle })).toBeVisible();
      const [sent] = await withClub(clubId, (tx) => tx.select().from(application).where(eq(application.youthConsentId, id)));
      expect(sent).toMatchObject({ name: "Kim Sample", email: guardianEmail });
      await page.goto(`/join/consent/${token}`);
      await expect(page.getByRole("heading", { level: 1, name: c.refusedTitle })).toBeVisible();
    });

    test("a link that doesn't work says so and names nobody", async ({ page }, info) => {
      const { token } = await request(`refused-${Date.now()}@example.org`);
      const changed = (token[0] === "A" ? "B" : "A") + token.slice(1);
      await page.goto(`/join/consent/${changed}`);
      await expect(page.getByRole("heading", { level: 1, name: c.refusedTitle })).toBeVisible();
      await expect(page.getByText("Sam Sample")).toHaveCount(0);
      await expect(page.getByRole("link", { name: c.startAgain })).toHaveAttribute("href", "/join");
      await expectAccessible(page);
      await shot(page, "youth-consent-refused", info.project.name, colorScheme);
    });
  });
}

test("an application sent after the consent link stopped working says so, and sends nothing", async ({ page }, info) => {
  const guardianEmail = `stopped-${info.project.name}-${Date.now()}@example.org`;
  const { id, token } = await request(guardianEmail);
  await withClub(clubId, (tx) => giveConsent(tx, token));
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${info.project.name.startsWith("phone") ? 133 : 132}` });
  await page.goto(`/join/consent/${token}`);
  await page.locator(".ma-radio", { hasText: typeName }).click();
  await page.getByRole("button", { name: j.continue }).click();
  await page.getByRole("textbox", { name: j.name, exact: true }).fill("Kim Sample");
  await page.getByRole("textbox", { name: j.email }).fill(guardianEmail);
  await page.getByRole("button", { name: j.continue }).click();
  await page.waitForTimeout(3000);
  // The link runs out while the form is open.
  await withClub(clubId, (tx) => tx.update(youthConsent).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(youthConsent.id, id)));
  await page.getByRole("button", { name: j.send }).click();
  await expect(page.getByRole("alert").getByText(j.failed.consent)).toBeVisible();
  await expect(page.getByRole("button", { name: j.send })).toHaveCount(0);
  expect(await withClub(clubId, (tx) => tx.select().from(application).where(eq(application.youthConsentId, id)))).toEqual([]);
  await page.getByRole("link", { name: j.reload }).click();
  await expect(page.getByRole("heading", { level: 1, name: c.refusedTitle })).toBeVisible();
});
