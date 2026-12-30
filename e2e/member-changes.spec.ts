import AxeBuilder from "@axe-core/playwright";
import { and, asc, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { auditEntry, memberChange, person, withClub } from "../src/db/index.ts";
import { changeOwnDetails } from "../src/lib/membership/index.ts";
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// The membership manager's queue of detail changes and the details to check (P1-13, docs/specs/my-membership.md, part 4).
// It changes the club-wide membership.reviewedFields setting, so it runs with the branding tests, one project at a time.
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.memberChanges;
const path = "/membership/changes";
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await setSetting(clubId, "membership.reviewedFields", ["name", "callSign"]);
});

test.afterAll(async () => {
  await setSetting(clubId, "membership.reviewedFields", ["name", "callSign"]);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

const nameOf = async (id: string) => (await withClub(clubId, (tx) => tx.select({ name: person.name }).from(person).where(eq(person.id, id))))[0]!.name;
const card = (page: Page, name: string) => page.locator("li").filter({ has: page.getByRole("heading", { name: new RegExp(name) }) });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`member changes, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager approves one change and rejects another, both audited", async ({ page }, info) => {
      const label = `${info.project.name} ${colorScheme}`;
      const approve = await personIdOf(clubId, await addMember(clubId, undefined, `Ann Change ${label}`));
      const reject = await personIdOf(clubId, await addMember(clubId, undefined, `Rob Change ${label}`));
      await withClub(clubId, async (tx) => {
        await changeOwnDetails(tx, approve, approve, { name: `Annie Change ${label}` });
        await changeOwnDetails(tx, reject, reject, { name: `Robbie Change ${label}` });
      });
      const managerEmail = await addMember(clubId, "membershipManager", `Change Manager ${label}`);
      const manager = await personIdOf(clubId, managerEmail);
      await signIn(page, managerEmail);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      await expect(card(page, `Ann Change ${label}`)).toContainText(`Annie Change ${label}`);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/member-changes-${info.project.name}-${colorScheme}.png`, fullPage: true });

      await card(page, `Ann Change ${label}`).getByRole("button", { name: m.approve, exact: false }).first().click();
      await expect(page.locator(".ma-alert").filter({ hasText: m.approved })).toBeVisible();
      expect(await nameOf(approve)).toBe(`Annie Change ${label}`);

      await card(page, `Rob Change ${label}`).getByRole("button", { name: new RegExp(`^${m.reject}`) }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(`Rob Change ${label}`);
      await expectAccessible(page);
      await dialog.getByRole("button", { name: m.reject }).click();
      await expect(page.locator(".ma-alert").filter({ hasText: m.rejected })).toBeVisible();
      expect(await nameOf(reject)).toBe(`Rob Change ${label}`);
      await expect(card(page, `Rob Change ${label}`)).toHaveCount(0);

      const decisions = await withClub(clubId, (tx) =>
        tx
          .select({ action: auditEntry.action })
          .from(auditEntry)
          .where(and(eq(auditEntry.actor, manager)))
          .orderBy(asc(auditEntry.seq)),
      );
      expect(decisions.map((entry) => entry.action)).toEqual(["memberName.update", "memberChange.approve", "memberChange.reject"]);
      const rows = await withClub(clubId, (tx) => tx.select({ status: memberChange.status }).from(memberChange).where(eq(memberChange.personId, reject)));
      expect(rows).toEqual([{ status: "rejected" }]);
    });
  });
}

test("the manager makes phone a detail to check, and a member's phone change then waits", async ({ page }, info) => {
  await signIn(page, await addMember(clubId, "membershipManager", `Settings Manager ${info.project.name}`));
  await page.goto(path);
  await page.getByRole("checkbox", { name: messages.myMembership.details.phone }).check();
  await page.getByRole("button", { name: m.settingsSave }).click();
  await expect(page.locator(".ma-alert").filter({ hasText: m.settingsSaved })).toBeVisible();
  expect(await getSetting(clubId, "membership.reviewedFields")).toEqual(["name", "phone", "callSign"]);
  const member = await personIdOf(clubId, await addMember(clubId, undefined, `Phone Change ${info.project.name}`));
  expect(await withClub(clubId, (tx) => changeOwnDetails(tx, member, member, { phone: "555-0188" }))).toEqual({ changed: [], queued: ["phone"] });
  await page.reload();
  await expect(card(page, `Phone Change ${info.project.name}`)).toContainText("555-0188");
  await setSetting(clubId, "membership.reviewedFields", ["name", "callSign"]);
});

test("a member gets not found on the queue, and the waiting change stays as it was", async ({ page }, info) => {
  const member = await personIdOf(clubId, await addMember(clubId, undefined, `Forged Change ${info.project.name}`));
  await withClub(clubId, (tx) => changeOwnDetails(tx, member, member, { name: `Forged Renamed ${info.project.name}` }));
  const email = await addMember(clubId, undefined, `Change Outsider ${info.project.name}`);
  await signIn(page, email);
  expect((await page.goto(path))!.status()).toBe(404);
  const [pending] = await withClub(clubId, (tx) => tx.select({ id: memberChange.id }).from(memberChange).where(and(eq(memberChange.personId, member), eq(memberChange.status, "pending"))));
  expect(pending).toBeTruthy();
  expect(await nameOf(member)).toBe(`Forged Change ${info.project.name}`);
});
