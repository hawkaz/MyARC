import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import { createMembershipTerm, updateMemberRecord } from "../src/lib/membership/index.ts";
import { addMember, addMembershipType, clubNameOf, personIdOf, retireType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// A member's own membership card page (P1-16, docs/specs/membership-cards.md, part 3).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const c = messages.membershipCard;
const types: string[] = [];
let clubId: string;

test.beforeAll(async ({ baseURL }) => {
  clubId = await seedClub(new URL(baseURL!).origin);
});

test.afterAll(async () => {
  for (const id of types) await retireType(clubId, id).catch(() => undefined);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership card, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member reaches their card from My membership and reads its name, call sign, type and expiry", async ({ page }, info) => {
      const label = `${info.project.name} ${colorScheme}`;
      const typeName = `Card Full ${randomUUID().slice(0, 8)}`;
      const typeId = await addMembershipType(clubId, { name: typeName });
      types.push(typeId);
      const email = await addMember(clubId, undefined, `Pat Card ${label}`);
      const personId = await personIdOf(clubId, email);
      const callSign = `N0C${randomUUID().slice(0, 6).toUpperCase()}`;
      await withClub(clubId, async (tx) => {
        await updateMemberRecord(tx, "system", personId, { callSign });
        await createMembershipTerm(tx, "system", { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
      });
      // Another member's card is nowhere on this page.
      const otherEmail = await addMember(clubId, undefined, `Other Card ${label}`);
      await withClub(clubId, async (tx) => createMembershipTerm(tx, "system", { personId: await personIdOf(clubId, otherEmail), membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" }));

      await signIn(page, email);
      await page.goto("/membership/me");
      await page.getByRole("link", { name: messages.myMembership.card }).click();
      await expect(page.getByRole("heading", { level: 1, name: c.title })).toBeVisible();
      // The card is a region named by the member's name, its heading, under the club's name.
      const card = page.getByRole("region", { name: `Pat Card ${label}` });
      await expect(card.getByRole("heading", { level: 2, name: `Pat Card ${label}` })).toBeVisible();
      await expect(card).toContainText(await clubNameOf(clubId));
      const value = (term: string) => card.getByRole("definition").filter({ has: page.locator(`xpath=preceding-sibling::dt[.="${term}"]`) });
      await expect(value(c.callSign)).toHaveText(callSign);
      await expect(value(c.callSign).locator(".ma-callsign")).toHaveText(callSign);
      await expect(value(c.type)).toHaveText(typeName);
      await expect(value(c.expires)).toHaveText(/^December 31, \d{4}$/);
      await expect(page.locator("main")).not.toContainText(`Other Card ${label}`);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/membership-card-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });

    test("someone with no current term is told they don't have a card yet", async ({ page }, info) => {
      const email = await addMember(clubId, undefined, `Nat Card ${info.project.name} ${colorScheme}`);
      await signIn(page, email);
      await page.goto("/membership/me/card");
      await expect(page.getByRole("heading", { level: 1, name: c.title })).toBeVisible();
      await expect(page.getByText(c.emptyTitle)).toBeVisible();
      await expect(page.getByRole("region")).toHaveCount(0);
      await expect(page.getByRole("link", { name: c.back })).toHaveAttribute("href", "/membership/me");
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/membership-card-empty-${info.project.name}-${colorScheme}.png`, fullPage: true });
    });
  });
}
