// The roster PDF (docs/specs/roster-export.md, part 4): a member asks for it on the roster, the worker
// makes it, and only they download it. This file runs the job worker itself, as e2e/jobs.spec.ts does.
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { person, withClub } from "../src/db/index.ts";
import { registerHandler, startJobs, stopJobs } from "../src/lib/jobs/index.ts";
import { createMembershipTerm, createMembershipType, ROSTER_PDF_JOB, ROSTER_PDF_RETRY } from "../src/lib/membership/index.ts";
import { rosterPdfJob } from "../src/lib/membership/roster-pdf.ts";
import { addMember, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const p = messages.rosterPdf;
const run = randomBytes(3).toString("hex").toUpperCase();
let clubId: string;
// Name and email reach members under every visibility the other roster tests set; phone never does.
const pdfMember = { name: `Piper Pdf ${run}`, email: `piper-${run.toLowerCase()}@example.org`, phone: `555-0199 x${run}` };
// A member of another type, left out when the PDF is filtered to Piper's type.
const otherMember = { name: `Quinn Pdf ${run}`, email: `quinn-${run.toLowerCase()}@example.org` };
const typeIds: Record<string, string> = {};

test.beforeAll(async ({ baseURL }, info) => {
  clubId = await seedClub(new URL(baseURL!).origin);
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
  await registerHandler(ROSTER_PDF_JOB, rosterPdfJob, ROSTER_PDF_RETRY);
  await withClub(clubId, async (tx) => {
    const newType = (name: string) =>
      createMembershipType(tx, "system", { name, priceCents: 2500, termMonths: 12, renewalModel: "calendar_year", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false });
    for (const [details, typeName] of [
      [pdfMember, `Pdf type ${run} ${info.project.name}`],
      [otherMember, `Pdf other type ${run} ${info.project.name}`],
    ] as const) {
      const typeId = await newType(typeName);
      typeIds[details.name] = typeId;
      const [added] = await tx.insert(person).values({ clubId, ...details }).returning({ id: person.id });
      await createMembershipTerm(tx, "system", { personId: added!.id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" });
    }
  });
});

test.afterAll(async () => {
  await stopJobs();
});

async function expectAccessible(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

/** The PDF's text, read back with pdf.js, spacing removed since table cells wrap. */
async function pdfText(bytes: Buffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  const pdf = await task.promise;
  let text = "";
  for (let n = 1; n <= pdf.numPages; n++) text += (await (await pdf.getPage(n)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
  await task.destroy();
  return text.replace(/\s+/g, "");
}
const squash = (value: string) => value.replace(/\s+/g, "");

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`roster PDF, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("a member creates a PDF of the filtered roster, waits for it and downloads what they see; no one else can", async ({ page }, info) => {
      await signIn(page, await addMember(clubId, "member", `Pdf Reader ${run}`));
      await page.goto(`/roster?type=${typeIds[pdfMember.name]}`);
      await page.getByRole("button", { name: messages.roster.createPdf }).click();
      await expect(page).toHaveURL(/\/roster\/pdf$/);
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      // The page refreshes itself until the worker has made the PDF.
      const download = page.getByRole("link", { name: p.download });
      await expect(download).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(p.ready)).toBeVisible();
      await expectAccessible(page);
      await page.screenshot({ path: `screenshots/roster-pdf-${info.project.name}-${colorScheme}.png`, fullPage: true });
      const response = await page.request.get((await download.getAttribute("href"))!);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toBe("application/pdf");
      expect(response.headers()["content-disposition"]).toMatch(/^attachment; filename="roster-\d{4}-\d{2}-\d{2}\.pdf"$/);
      const text = await pdfText(await response.body());
      for (const shown of [pdfMember.name, pdfMember.email]) expect(text).toContain(squash(shown));
      for (const hidden of [pdfMember.phone, otherMember.name]) expect(text).not.toContain(squash(hidden));

      // Another member, with this PDF on the server, finds none of theirs.
      await signIn(page, await addMember(clubId, "member", `Pdf Other ${run}`));
      await page.goto("/roster/pdf");
      await expect(page.getByText(p.none)).toBeVisible();
      await expect(page.getByRole("link", { name: p.download })).toHaveCount(0);
      expect((await page.request.get("/roster/pdf/download")).status()).toBe(404);
      await expectAccessible(page);
      // When queueing failed, the page says so and nothing else.
      await page.goto("/roster/pdf?error=start");
      await expect(page.getByText(p.notStarted)).toBeVisible();
      await expect(page.getByText(p.none)).toHaveCount(0);
      await expectAccessible(page);
    });
  });
}

test("someone without directory.view gets not found", async ({ page }) => {
  await signIn(page, await addMember(clubId, undefined, `Pdf Guest ${run}`));
  expect((await page.goto("/roster/pdf"))?.status()).toBe(404);
  expect((await page.request.get("/roster/pdf/download")).status()).toBe(404);
});
