// Membership card PDFs (docs/specs/membership-cards.md, part 4): a member creates their own, the
// membership manager prints any member's, and the worker makes them. This file runs the job worker
// itself, as e2e/roster-pdf.spec.ts does. Sample data only (call signs like N0CALL).
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { withClub } from "../src/db/index.ts";
import { registerHandler, startJobs, stopJobs } from "../src/lib/jobs/index.ts";
import { CARD_PDF_JOB, CARD_PDF_RETRY, createMembershipTerm, latestCardPdfJob, updateMemberRecord } from "../src/lib/membership/index.ts";
import { cardPdfJob } from "../src/lib/membership/card-pdf.ts";
import { addMember, addMembershipType, personIdOf, retireType, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.cardPdf;
const types: string[] = [];
let clubId: string;
let typeId: string;
let typeName: string;

test.beforeAll(async ({ baseURL }, info) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
  await registerHandler(CARD_PDF_JOB, cardPdfJob, CARD_PDF_RETRY);
  typeName = `Card Pdf ${info.project.name} ${randomUUID().slice(0, 8)}`;
  typeId = await addMembershipType(clubId, { name: typeName });
  types.push(typeId);
});

test.afterAll(async () => {
  await stopJobs();
  for (const id of types) await retireType(clubId, id).catch(() => undefined);
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
}

/** A member with a current term and a call sign of their own; returns their email, person ID and call sign. */
async function member(name: string, roleKey?: string) {
  const email = await addMember(clubId, roleKey, name);
  const personId = await personIdOf(clubId, email);
  const callSign = `N0P${randomUUID().slice(0, 6).toUpperCase()}`;
  await withClub(clubId, async (tx) => {
    await updateMemberRecord(tx, "system", personId, { callSign });
    await createMembershipTerm(tx, "system", { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
  });
  return { email, personId, callSign };
}

/** The PDF's text, read back with pdf.js, spacing removed. */
async function pdfText(bytes: Buffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  const pdf = await task.promise;
  const text = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
  await task.destroy();
  return text.replace(/\s+/g, "");
}
const squash = (value: string) => value.replace(/\s+/g, "");

/** Waits on the card PDF page for the worker, then downloads the PDF and returns its text. */
async function downloadCard(page: Page, name: string): Promise<string> {
  await expect(page).toHaveURL(/\/membership\/card\/pdf$/);
  await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
  const download = page.getByRole("link", { name: p.download });
  await expect(download).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(p.ready.replace("{name}", name))).toBeVisible();
  const response = await page.request.get((await download.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
  return pdfText(await response.body());
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`membership card PDF, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member creates their own card PDF and downloads it; another member gets none of it", async ({ page }, info) => {
      const label = `${info.project.name} ${colorScheme}`;
      const pat = await member(`Pat Print ${label}`);
      await signIn(page, pat.email);
      await page.goto("/membership/me/card");
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/membership-card-with-pdf-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await page.getByRole("button", { name: p.create }).click();
      const text = await downloadCard(page, `Pat Print ${label}`);
      for (const shown of [`Pat Print ${label}`, `Call sign: ${pat.callSign}`, `Membership type: ${typeName}`]) expect(text).toContain(squash(shown));
      expect(text).toMatch(/Expires:December31,\d{4}/);
      await expect(page.getByRole("link", { name: p.back })).toHaveAttribute("href", "/membership/me/card");
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/membership-card-pdf-${info.project.name}-${colorScheme}.png`, fullPage: true });

      // Another member finds none of it.
      await signIn(page, (await member(`Lee Print ${label}`)).email);
      await page.goto("/membership/card/pdf");
      await expect(page.getByText(p.none)).toBeVisible();
      expect((await page.request.get("/membership/card/pdf/download")).status()).toBe(404);
      await expectAccessible(page);
    });

    test("the membership manager prints a member's card from the member page", async ({ page }, info) => {
      const sam = await member(`Sam Printed ${info.project.name} ${colorScheme}`);
      await signIn(page, await addMember(clubId, "membershipManager", `Morgan Printer ${info.project.name} ${colorScheme}`));
      await page.goto(`/membership/members/${sam.personId}`);
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/member-card-button-${info.project.name}-${colorScheme}.png`, fullPage: true });
      await page.getByRole("button", { name: p.create }).click();
      const text = await downloadCard(page, `Sam Printed ${info.project.name} ${colorScheme}`);
      expect(text).toContain(squash(`Call sign: ${sam.callSign}`));
      await expect(page.getByRole("link", { name: p.backToMember.replace("{name}", `Sam Printed ${info.project.name} ${colorScheme}`) })).toHaveAttribute("href", `/membership/members/${sam.personId}`);
      await expectAccessible(page);
    });
  });
}

for (const roleKey of [undefined, "member", "treasurer"] as const) {
  test(`someone with the ${roleKey ?? "no"} role who points the form at another member gets not found, and nothing is queued`, async ({ page }, info) => {
    const label = `${info.project.name} ${roleKey ?? "none"}`;
    const pat = await member(`Pat Forger ${label}`, roleKey);
    const other = await member(`Other Forged ${label}`);
    await signIn(page, pat.email);
    await page.goto("/membership/me/card");
    await page.locator("form").filter({ has: page.getByRole("button", { name: p.create }) }).evaluate((form, id) => {
      const input = document.createElement("input");
      Object.assign(input, { type: "hidden", name: "person", value: id });
      form.append(input);
    }, other.personId);
    await page.getByRole("button", { name: p.create }).click();
    await expect(page.getByText("This page could not be found").first()).toBeVisible();
    expect(await latestCardPdfJob(clubId, pat.personId)).toBeUndefined();
    expect((await page.request.get("/membership/card/pdf/download")).status()).toBe(404);
    // Nor do they see the member page's button: the page is not found for them.
    expect((await page.goto(`/membership/members/${other.personId}`))!.status()).toBe(404);
  });
}
