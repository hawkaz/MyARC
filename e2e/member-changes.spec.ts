import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { and, asc, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { auditEntry, memberChange, person, role, roleGrant, rolePermission, withClub } from "../src/db/index.ts";
import { changeOwnDetails, updateMemberRecord } from "../src/lib/membership/index.ts";
import { getSetting, setSetting } from "../src/lib/settings/index.ts";
import { addMember, personIdOf, revokeMemberRole, seedClub } from "./support/seed.ts";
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
const card = (page: Page, name: string) => page.locator("li").filter({ has: page.getByRole("heading", { name: new RegExp(`for ${name}$`) }) });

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
      await expect(page.locator(".ma-alert").filter({ hasText: `Approved: name change for Annie Change ${label}` })).toBeVisible();
      expect(await nameOf(approve)).toBe(`Annie Change ${label}`);

      await card(page, `Rob Change ${label}`).getByRole("button", { name: new RegExp(`^${m.reject}`) }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(`Rob Change ${label}`);
      await expectAccessible(page);
      await dialog.getByRole("button", { name: m.reject }).click();
      await expect(page.locator(".ma-alert").filter({ hasText: `Rejected: name change for Rob Change ${label}` })).toBeVisible();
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
  const email = await addMember(clubId, "membershipManager", `Settings Manager ${info.project.name}`);
  const manager = await personIdOf(clubId, email);
  await signIn(page, email);
  await page.goto(path);
  // React Aria draws the box over the input, so tick it by its label.
  await page.locator("label").filter({ has: page.getByRole("checkbox", { name: messages.myMembership.details.phone }) }).click();
  await expect(page.getByRole("checkbox", { name: messages.myMembership.details.phone })).toBeChecked();
  await page.getByRole("button", { name: m.settingsSave }).click();
  await expect(page.locator(".ma-alert").filter({ hasText: m.settingsSaved })).toBeVisible();
  expect(await getSetting(clubId, "membership.reviewedFields")).toEqual(["name", "phone", "callSign"]);
  const [audit] = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.actor, manager), eq(auditEntry.action, "setting.update"))));
  expect(audit).toMatchObject({ targetId: "membership.reviewedFields", after: { value: ["name", "phone", "callSign"] } });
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

test("an approval the value no longer passes says why, keeps the change waiting, and the buttons work again", async ({ page }, info) => {
  const member = await personIdOf(clubId, await addMember(clubId, undefined, `Call Change ${info.project.name}`));
  const other = await personIdOf(clubId, await addMember(clubId, undefined, `Call Holder ${info.project.name}`));
  // The database outlives a run, so each run takes a call sign of its own.
  const callSign = `N9${Array.from(randomBytes(4), (byte) => String.fromCharCode(65 + (byte % 26))).join("")}`;
  await withClub(clubId, (tx) => changeOwnDetails(tx, member, member, { callSign }));
  // Another person takes the call sign before the manager decides.
  await withClub(clubId, (tx) => updateMemberRecord(tx, "system", other, { callSign }));
  await signIn(page, await addMember(clubId, "membershipManager", `Call Manager ${info.project.name}`));
  await page.goto(path);
  await card(page, `Call Change ${info.project.name}`).getByRole("button", { name: new RegExp(`^${m.approve}`) }).click();
  const alert = page.locator(".ma-alert").filter({ hasText: `Couldn’t approve call sign change for Call Change ${info.project.name}` });
  await expect(alert).toContainText(m.errors.callSign.taken);
  const buttons = card(page, `Call Change ${info.project.name}`);
  await expect(buttons.getByRole("button", { name: new RegExp(`^${m.reject}`) })).toBeEnabled();
  await expect(buttons.getByRole("button", { name: new RegExp(`^${m.reject}`) })).not.toHaveAttribute("aria-disabled", "true");
  const rows = await withClub(clubId, (tx) => tx.select({ status: memberChange.status }).from(memberChange).where(eq(memberChange.personId, member)));
  expect(rows).toEqual([{ status: "pending" }]);
  await expectAccessible(page);
});

test("a decision after losing membership.manage changes nothing", async ({ page }, info) => {
  const member = await personIdOf(clubId, await addMember(clubId, undefined, `Lost Change ${info.project.name}`));
  await withClub(clubId, (tx) => changeOwnDetails(tx, member, member, { name: `Lost Renamed ${info.project.name}` }));
  const email = await addMember(clubId, "membershipManager", `Lost Manager ${info.project.name}`);
  await signIn(page, email);
  await page.goto(path);
  await revokeMemberRole(clubId, email, "membershipManager");
  await card(page, `Lost Change ${info.project.name}`).getByRole("button", { name: new RegExp(`^${m.approve}`) }).click();
  // The page answers not found now; the change still waits and the name is unchanged.
  await expect(page.getByRole("heading", { level: 1, name: m.title })).toHaveCount(0);
  expect(await nameOf(member)).toBe(`Lost Change ${info.project.name}`);
  const rows = await withClub(clubId, (tx) => tx.select({ status: memberChange.status }).from(memberChange).where(eq(memberChange.personId, member)));
  expect(rows).toEqual([{ status: "pending" }]);
});

test("a manager who doesn't see every roster field sees no phone or address values", async ({ page }, info) => {
  await setSetting(clubId, "membership.reviewedFields", ["name", "phone", "callSign"]);
  const member = await personIdOf(clubId, await addMember(clubId, undefined, `Hidden Phone ${info.project.name}`));
  await withClub(clubId, (tx) => changeOwnDetails(tx, member, member, { phone: "555-0161" }));
  await setSetting(clubId, "membership.reviewedFields", ["name", "callSign"]);
  const email = await addMember(clubId, undefined, `Narrow Manager ${info.project.name}`);
  const manager = await personIdOf(clubId, email);
  await withClub(clubId, async (tx) => {
    const [added] = await tx.insert(role).values({ key: `narrow-${manager}` }).returning({ id: role.id });
    await tx.insert(rolePermission).values({ roleId: added!.id, permission: "membership.manage" });
    await tx.insert(roleGrant).values({ roleId: added!.id, personId: manager });
  });
  await signIn(page, email);
  const response = await page.goto(path);
  await expect(card(page, `Hidden Phone ${info.project.name}`)).toContainText(m.hiddenValue);
  expect(await response!.text()).not.toContain("555-0161");
});
