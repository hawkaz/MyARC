import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };
import { MAIL_HTTP_PORT, MAIL_SMTP_PORT, MAIL_SMTP_PORT_2 } from "./support/mail-capture.ts";
import { addMember, seedClub, setMemberEmail, sendToMailCapture } from "./support/seed.ts";
import { signIn } from "./support/sign-in.ts";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const e = messages.emailSettings;

let clubId: string;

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

async function chooseTransport(page: Page, name: string) {
  await page.getByRole("button", { name: new RegExp(e.transport) }).click();
  await page.getByRole("option", { name }).click();
}

const mailTo = async (email: string, port?: number) =>
  (await fetch(`http://127.0.0.1:${MAIL_HTTP_PORT}/messages?to=${encodeURIComponent(email)}${port ? `&port=${port}` : ""}`).then((r) => r.json())) as string[];

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`email settings, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("an administrator sees each transport's fields, the field errors and the test result", async ({ page }, info) => {
      const email = await addMember(clubId, "administrator");
      await signIn(page, email);
      await page.getByRole("link", { name: messages.nav.email, exact: true, includeHidden: true }).first().waitFor({ state: "attached" });
      await page.goto("/admin/email");
      await expect(page.getByRole("heading", { level: 1, name: e.title })).toBeVisible();
      await expect(page.getByLabel(e.host, { exact: true })).toHaveValue("127.0.0.1");
      await expect(page.getByLabel(e.password, { exact: true })).toHaveValue("");
      await expect(page.getByText(e.secretNotSaved)).toBeVisible();
      await expect(page.getByLabel(e.brevoApiKey, { exact: true })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "email-settings-smtp", info.project.name, colorScheme);

      await chooseTransport(page, e.transports.brevo);
      await expect(page.getByLabel(e.brevoApiKey, { exact: true })).toBeVisible();
      await expect(page.getByLabel(e.host, { exact: true })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "email-settings-brevo", info.project.name, colorScheme);

      await chooseTransport(page, e.transports.none);
      await expect(page.getByText(e.notSetUp)).toBeVisible();
      await expect(page.getByLabel(e.fromAddress, { exact: true })).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, "email-settings-none", info.project.name, colorScheme);

      // A field error saves nothing and keeps what was typed.
      await chooseTransport(page, e.transports.smtp);
      await page.getByLabel(e.host, { exact: true }).fill("");
      await page.getByLabel(e.port, { exact: true }).fill("99999");
      await page.getByRole("button", { name: e.save }).click();
      await expect(page.getByRole("alert").filter({ hasText: e.invalid })).toBeVisible();
      await expect(page.getByText(e.hostError)).toBeVisible();
      await expect(page.getByText(e.portError)).toBeVisible();
      await expect(page.getByLabel(e.port, { exact: true })).toHaveValue("99999");
      // The summary at the top links to each invalid field.
      await page.getByRole("alert").filter({ hasText: e.invalid }).getByRole("link", { name: e.host }).click();
      await expect(page.getByLabel(e.host, { exact: true })).toBeFocused();
      await expectAccessible(page);
      await shot(page, "email-settings-invalid", info.project.name, colorScheme);

      // The test goes through the saved settings to the administrator.
      await page.reload();
      await page.getByRole("button", { name: e.sendTest }).click();
      await expect(page.getByRole("status").filter({ hasText: e.testSent.replace("{email}", email) })).toBeVisible();
      await expect.poll(async () => (await mailTo(email)).some((raw) => raw.includes("Test email from"))).toBe(true);
      await expectAccessible(page);
      await shot(page, "email-settings-test-sent", info.project.name, colorScheme);

      // A refused recipient shows the server's answer and the fix.
      const refused = email.replace("@example.org", "@refused.example.org");
      await setMemberEmail(clubId, email, refused);
      await page.reload();
      await page.getByRole("button", { name: e.sendTest }).click();
      const failed = page.getByRole("alert").filter({ hasText: e.testFailed });
      await expect(failed).toContainText("Mailbox unavailable");
      await expect(failed).toContainText(e.fixSmtp);
      await expectAccessible(page);
      await shot(page, "email-settings-test-failed", info.project.name, colorScheme);
    });

    test("someone without admin.settings gets no menu item and no page", async ({ page }) => {
      await signIn(page, await addMember(clubId, "treasurer"));
      await expect(page.getByRole("link", { name: messages.nav.email, exact: true, includeHidden: true })).toHaveCount(0);
      const response = await page.goto("/admin/email");
      expect(response?.status()).toBe(404);
    });
  });
}

test("a sign-in code arrives through SMTP settings saved in the browser", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Changes club settings; one project is enough.");
  await sendToMailCapture(clubId, MAIL_SMTP_PORT);
  await signIn(page, await addMember(clubId, "administrator"));
  await page.goto("/admin/email");
  await page.getByLabel(e.port, { exact: true }).fill(String(MAIL_SMTP_PORT_2));
  await page.getByLabel(e.fromName, { exact: true }).fill("Sample Radio Club");
  await page.getByRole("button", { name: e.save }).click();
  await expect(page.getByRole("status").filter({ hasText: e.saved })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: e.saved }).locator("..")).toBeFocused();
  await page.reload();
  await expect(page.getByLabel(e.port, { exact: true })).toHaveValue(String(MAIL_SMTP_PORT_2));

  // A new member signs in; the code arrives on the second port, which only the saved settings name.
  const member = await addMember(clubId);
  await page.context().clearCookies();
  await signIn(page, member);
  expect((await mailTo(member, MAIL_SMTP_PORT_2)).some((raw) => /code: \d{6}/.test(raw))).toBe(true);
});
