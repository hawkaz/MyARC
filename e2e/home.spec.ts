import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// WCAG 2.2 AA is the floor (ADR 0013).
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`home page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("has one h1 and no accessibility violations", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "MyARC" })).toBeVisible();
      await expect(page.locator("h1")).toHaveCount(1);
      // Exactly one logo is shown in each theme.
      await expect(page.locator("h1 img:visible")).toHaveCount(1);
      await expect(page.getByRole("main")).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
      expect(results.violations).toEqual([]);

      // Saved for reviewers; CI uploads the screenshots folder as an artifact.
      await page.screenshot({ path: `screenshots/home-${test.info().project.name}-${colorScheme}.png`, fullPage: true });
    });

    test("loads the design system tokens and fonts from the app itself", async ({ page, baseURL }) => {
      const appOrigin = new URL(baseURL!).origin;
      const outsideRequests: string[] = [];
      page.on("request", (request) => {
        const type = request.resourceType();
        const url = request.url();
        if ((type === "font" || type === "stylesheet") && !url.startsWith("data:") && new URL(url).origin !== appOrigin) {
          outsideRequests.push(request.url());
        }
      });
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);

      const styles = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const body = getComputedStyle(document.body);
        return {
          surface: root.getPropertyValue("--surface").trim(),
          bodyBackground: body.backgroundColor,
          fontFamily: body.fontFamily,
          fontLoaded: document.fonts.check('1rem "Atkinson Hyperlegible Next"'),
        };
      });

      expect(styles.surface).toBe(colorScheme === "light" ? "#f7f5f0" : "#0f1719");
      expect(styles.bodyBackground).toBe(colorScheme === "light" ? "rgb(247, 245, 240)" : "rgb(15, 23, 25)");
      expect(styles.fontFamily).toContain("Atkinson Hyperlegible Next");
      expect(styles.fontLoaded).toBe(true);
      // No outside font service: every font and stylesheet comes from the app.
      expect(outsideRequests).toEqual([]);
    });
  });
}

test("reflows at 320px without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
