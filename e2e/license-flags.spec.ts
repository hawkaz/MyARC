// License flags on the member page (docs/specs/license-flags.md). Sample data only.
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { and, eq, sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { auditEntry, licenseFlag, role, rolePermission, withClub } from "../src/db/index.ts";
import { updateMemberRecord } from "../src/lib/membership/index.ts";
import { revokeRole } from "../src/lib/permissions/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.members;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);

let clubId: string;
// The database outlives a run, so each run's sample people get their own names.
const run = randomBytes(2).toString("hex").toUpperCase();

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

/** A member with a call sign, an expired-license flag and a class-change flag. Returns their person ID and call sign. */
async function flagged(name: string) {
  const personId = await personIdOf(clubId, await addMember(clubId, undefined, name));
  // Each member gets their own call sign, unique in the club: N0 then four letters.
  const callSign = `N0${randomBytes(3).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase().slice(0, 4)}`;
  await withClub(clubId, async (tx) => {
    await updateMemberRecord(tx, "system", personId, { callSign, licenseClass: "E" });
    await tx.insert(licenseFlag).values([
      { clubId, personId, callSign, kind: "expired", flaggedAt: new Date("2026-12-28T12:00:00Z") },
      { clubId, personId, callSign, kind: "classChanged", previousClass: "G", newClass: "E", flaggedAt: new Date("2026-12-21T12:00:00Z") },
    ]);
  });
  return { personId, callSign };
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`license flags, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager sees the flags and clears one, audited", async ({ page }, info) => {
      const name = `Avery ${run} ${info.project.name} ${colorScheme}`;
      const { personId, callSign } = await flagged(name);
      await signIn(page, await addMember(clubId, "membershipManager"));
      await page.goto(`/membership/members/${personId}`);
      await expect(page.getByRole("heading", { level: 3, name: m.flags })).toBeVisible();
      const items = page.getByRole("listitem").filter({ hasText: /Flagged/ });
      // Newest first.
      await expect(items.nth(0)).toContainText(m.flagKinds.expired);
      await expect(items.nth(0)).toContainText(`${callSign}. ${fill(m.flaggedOn, { date: "December 28, 2026" })}`);
      await expect(items.nth(1)).toContainText(m.flagKinds.classChanged);
      await expect(items.nth(1)).toContainText(fill(m.flagClassChange, { previousClass: m.classes.G, newClass: m.classes.E }));
      await expectAccessible(page);
      await shot(page, "license-flags", info.project.name, colorScheme);

      const clear = items.nth(0).getByRole("button", { name: m.clearFlag });
      await clear.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: fill(m.flagClearedText, { name, kind: m.flagKinds.expired }) })).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: /Flagged/ })).toHaveCount(1);
      await expect(page.getByRole("listitem").filter({ hasText: m.flagKinds.expired })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "license-flags-cleared", info.project.name, colorScheme);

      const audits = await withClub(clubId, (tx) =>
        tx
          .select({ after: auditEntry.after })
          .from(licenseFlag)
          .innerJoin(auditEntry, and(eq(auditEntry.action, "licenseFlag.clear"), eq(auditEntry.targetId, sql`${licenseFlag.id}::text`)))
          .where(eq(licenseFlag.personId, personId)),
      );
      expect(audits).toEqual([{ after: { personId, callSign, kind: "expired" } }]);
    });
  });
}

test("someone with membership.view but not membership.manage sees the flags without a Clear button", async ({ page }) => {
  await withClub(clubId, async (tx) => {
    const [created] = await tx.insert(role).values({ clubId, key: "membershipViewer" }).onConflictDoNothing().returning({ id: role.id });
    if (created) await tx.insert(rolePermission).values({ clubId, roleId: created.id, permission: "membership.view" });
  });
  const { personId } = await flagged(`Blake ${run} read`);
  await signIn(page, await addMember(clubId, "membershipViewer"));
  await page.goto(`/membership/members/${personId}`);
  await expect(page.getByRole("heading", { level: 3, name: m.flags })).toBeVisible();
  await expect(page.getByRole("button", { name: m.clearFlag })).toHaveCount(0);
  await expectAccessible(page);
});

test("a member with no flags shows no flag list", async ({ page }) => {
  const personId = await personIdOf(clubId, await addMember(clubId, undefined, `Casey ${run} clear`));
  await signIn(page, await addMember(clubId, "membershipManager"));
  await page.goto(`/membership/members/${personId}`);
  await expect(page.getByRole("heading", { level: 1, name: `Casey ${run} clear` })).toBeVisible();
  await expect(page.getByRole("heading", { name: m.flags })).toHaveCount(0);
});

test("a clear after membership.manage is taken away changes nothing", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club data; one project is enough.");
  const { personId } = await flagged(`Dana ${run} revoked`);
  const email = await addMember(clubId, "membershipManager");
  await signIn(page, email);
  await page.goto(`/membership/members/${personId}`);
  await withClub(clubId, async (tx) => {
    const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, "membershipManager")));
    await revokeRole(tx, "system", found!.id, { person: await personIdOf(clubId, email) });
  });
  await page.getByRole("button", { name: m.clearFlag }).first().click();
  // Without membership.view the page itself is not found now; the address says nothing was cleared.
  await expect(page).toHaveURL(new RegExp(`/membership/members/${personId}\\?notCleared=gone$`));
  const stored = await withClub(clubId, (tx) => tx.select({ clearedAt: licenseFlag.clearedAt, clearedBy: licenseFlag.clearedBy }).from(licenseFlag).where(eq(licenseFlag.personId, personId)));
  expect(stored).toEqual([
    { clearedAt: null, clearedBy: null },
    { clearedAt: null, clearedBy: null },
  ]);
});
