import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import messages from "../messages/en-US.json" with { type: "json" };
import { memberRecord, payment, person, withClub } from "../src/db/index.ts";
import { getMemberImport, IMPORT_PROVIDER, runImport } from "../src/lib/membership/index.ts";
import { addMember, personIdOf, seedClub } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const m = messages.memberImport;
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

let clubId: string;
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
const select = (page: Page, label: string) => page.locator(".ma-select", { has: page.getByText(label, { exact: true }) }).getByRole("button");

async function choose(page: Page, label: string, option: string) {
  await select(page, label).click();
  await page.getByRole("option", { name: new RegExp(`^${option}`) }).click();
}

// React Aria hides the radio input itself, so choose by its label.
const choosePayments = (page: Page) => page.getByText(m.kinds.payments, { exact: true }).click();

async function upload(page: Page, name: string, text: string) {
  await choosePayments(page);
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await expect(page.getByRole("status").filter({ hasText: fill(m.chosen, { name }) })).toBeVisible();
  await page.getByRole("button", { name: m.upload }).click();
  await page.waitForURL(/\/membership\/import\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`payment import, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the membership manager imports payment history: matched columns, problems by line, totals to the cent, and the result", async ({ page }, info) => {
      const tag = `${run} ${info.project.name} ${colorScheme}`;
      // A member already in the club, with a call sign unique to this run: N0 then four letters.
      const callSign = `N0${randomBytes(3).toString("hex").replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!).toUpperCase().slice(0, 4)}`;
      const payer = await withClub(clubId, async (tx) => {
        const [added] = await tx.insert(person).values({ clubId, name: `Avery ${tag}` }).returning({ id: person.id });
        await tx.insert(memberRecord).values({ clubId, personId: added!.id, callSign });
        return added!.id;
      });
      const manager = await addMember(clubId, "membershipManager");
      await signIn(page, manager);
      const header = "Call Sign,Payment Date,Amount,Fee,For,Receipt";
      const good = [`${callSign},1/15/2026,$30.00,1.17,Dues,${tag}-1`, `${callSign},2026-03-01,0.10,,Donation,${tag}-2`, `${callSign},2026-03-02,0.20,,,${tag}-3`];

      await page.goto("/membership/import");
      await expect(page.getByRole("radiogroup", { name: m.kindLabel })).toBeVisible();
      await choosePayments(page);
      await expect(page.getByRole("radio", { name: new RegExp(`^${m.kinds.payments}`) })).toBeChecked();
      await expectAccessible(page);
      await shot(page, "payment-import-upload", info.project.name, colorScheme);

      await upload(page, `problems ${tag}.csv`, [header, ...good, `W1AW,2026-02-30,-5.00,,Raffle,`].join("\n"));
      await expect(page.getByRole("group", { name: m.groups.payer })).toBeVisible();
      await expect(select(page, m.fields.callSign)).toContainText("Call Sign");
      await expect(select(page, m.fields.paidOn)).toContainText("Payment Date");
      await expect(select(page, m.fields.reference)).toContainText("Receipt");
      await expect(page.getByText(m.amountHelp)).toBeVisible();
      await expect(page.getByText(m.purposeHelp)).toBeVisible();
      await expect(page.getByText(m.dateHelp)).toBeVisible();
      // Without a column for Paid on, the error is on Paid on.
      await choose(page, m.fields.paidOn, m.notInFile);
      await page.getByRole("button", { name: m.preview }).click();
      await expect(page.locator(".ma-alert")).toContainText(m.matchErrors.paymentMapping);
      await expect(page.locator(".ma-select", { has: page.getByText(m.fields.paidOn, { exact: true }) })).toContainText(m.matchErrors.paymentMapping);
      await choose(page, m.fields.paidOn, "Payment Date");
      await expectAccessible(page);
      await shot(page, "payment-import-match", info.project.name, colorScheme);

      await page.getByRole("button", { name: m.preview }).click();
      await page.waitForURL(/\/preview$/);
      const problems = page.getByRole("region", { name: m.problemsTable });
      await expect(problems.getByRole("row", { name: new RegExp(`^5 ${m.groups.payer}`) })).toContainText(m.problems.payer_notFound);
      await expect(problems.getByRole("row", { name: new RegExp(`^5 ${m.fields.paidOn}`) })).toContainText(m.problems.paidOn_invalid);
      await expect(problems.getByRole("row", { name: new RegExp(`^5 ${m.fields.amount}`) })).toContainText(m.problems.amount_refund);
      await expect(problems.getByRole("row", { name: new RegExp(`^5 ${m.fields.purpose}`) })).toContainText("Raffle");
      await expect(page.getByRole("button", { name: m.importPayments })).toHaveCount(0);
      await expect(page.getByRole("region", { name: m.paymentSampleTable }).getByRole("row", { name: /^5 / })).toContainText(m.paymentUnreadable);
      await expectAccessible(page);
      await shot(page, "payment-import-preview-problems", info.project.name, colorScheme);

      await page.getByRole("link", { name: m.uploadFixed }).click();
      // Recent imports show what each file held.
      await expect(page.getByRole("row", { name: new RegExp(`problems ${tag}\\.csv`) })).toContainText(m.kinds.payments);
      // A file with column names and no payments can't be imported.
      await upload(page, `empty ${tag}.csv`, header);
      await page.getByRole("button", { name: m.preview }).click();
      await page.waitForURL(/\/preview$/);
      await expect(page.getByText(m.noRowsPayments)).toBeVisible();
      await expect(page.getByRole("button", { name: m.importPayments })).toHaveCount(0);
      await page.goto("/membership/import");
      const importId = await upload(page, `fixed ${tag}.csv`, [header, ...good].join("\n"));
      await page.getByRole("button", { name: m.preview }).click();
      await page.waitForURL(/\/preview$/);
      // $30.00 + $0.10 + $0.20 is exactly $30.30, and the fee $1.17 leaves $29.13.
      const total = (key: keyof typeof m.counts) => page.locator("dl div", { has: page.getByRole("term").filter({ hasText: m.counts[key] }) }).getByRole("definition");
      await expect(total("newPayments")).toHaveText("3");
      await expect(total("amountCents")).toHaveText("$30.30");
      await expect(total("feeCents")).toHaveText("$1.17");
      await expect(total("netCents")).toHaveText("$29.13");
      const sample = page.getByRole("region", { name: m.paymentSampleTable });
      await expect(sample.getByRole("row", { name: /^2 / })).toContainText(fill(m.feeText, { fee: "$1.17" }));
      // The club's name for the matched member, though the file has only the call sign.
      await expect(sample.getByRole("row", { name: /^2 / })).toContainText(`Avery ${tag}`);
      await expectAccessible(page);
      await shot(page, "payment-import-preview", info.project.name, colorScheme);

      await page.getByRole("button", { name: m.importPayments }).click();
      await page.waitForURL(`**/membership/import/${importId}/result`);
      // This test stands in for the worker, which end-to-end runs don't start.
      await withClub(clubId, async (tx) => runImport(tx, await personIdOf(clubId, manager), importId));
      await page.getByRole("link", { name: m.refresh }).click();
      await expect(page.getByText(fill(m.resultDoneTitle, { file: `fixed ${tag}.csv` }))).toBeVisible();
      await expect(total("amountCents")).toHaveText("$30.30");
      await expect(total("feeCents")).toHaveText("$1.17");
      await expect(total("netCents")).toHaveText("$29.13");
      await expect(total("newPayments")).toHaveText("3");
      await expectAccessible(page);
      await shot(page, "payment-import-result", info.project.name, colorScheme);
      expect((await withClub(clubId, (tx) => getMemberImport(tx, importId)))!.counts).toMatchObject({ newPayments: 3, amountCents: 3030 });
      const stored = await withClub(clubId, (tx) => tx.select().from(payment).where(and(eq(payment.payerPersonId, payer), eq(payment.provider, IMPORT_PROVIDER))));
      expect(stored.map((p) => p.grossCents).sort((a, b) => a - b)).toEqual([10, 20, 3000]);
    });
  });
}
