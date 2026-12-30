import { expect, test } from "@playwright/test";

test.describe("VeriRAG smoke, CSP & responsive checks", () => {
  test("renders all 3 views with strict CSP header and zero console/page errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        // Ignore expected network failure when CI web job runs without live backend
        if (!text.includes("Failed to load resource") && !text.includes("ERR_CONNECTION_REFUSED")) {
          consoleErrors.push(text);
        }
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Workbench (/)
    const homeResponse = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(homeResponse?.status()).toBe(200);
    const cspHeader = homeResponse?.headers()["content-security-policy"] || "";
    expect(cspHeader).toContain("default-src 'self'");
    expect(cspHeader).toContain("object-src 'none'");
    expect(cspHeader).toContain("frame-ancestors 'none'");
    expect(cspHeader).not.toContain("'unsafe-eval'");

    await expect(page.getByRole("heading", { name: /Workbench/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Run grounded query/i })).toBeVisible();

    // Verify theme toggle works cleanly
    const themeBtn = page.locator('button[aria-label*="theme"]:visible');
    await themeBtn.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await themeBtn.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // 2. Documents (/documents)
    await page
      .getByRole("navigation", { name: "Primary views" })
      .getByRole("link", { name: "Documents" })
      .click();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(page.getByRole("heading", { name: /Indexed documents/i })).toBeVisible();

    // 3. Evaluations (/evals)
    await page
      .getByRole("navigation", { name: "Primary views" })
      .getByRole("link", { name: "Evaluations" })
      .click();
    await expect(page).toHaveURL(/\/evals$/);
    await expect(page.getByRole("heading", { name: /Evaluations/i })).toBeVisible();

    // 4. Mobile 375px horizontal overflow check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test("preserves drafts across modes and supports keyboard dismissal", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Exact code lookup/ }).click();
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveValue(/ERR_RATE_4291/);
  await page.getByRole("tab", { name: /Structured extraction/ }).click();
  await page.getByLabel("Target schema").selectOption("architecture_spec");
  await expect(page.getByRole("textbox")).toHaveValue(/HNSW/);
  await page.getByRole("tab", { name: /Grounded Q&A/ }).click();
  await expect(page.getByRole("textbox")).toHaveValue(/ERR_RATE_4291/);
  await page.getByLabel("Retrieval mode").selectOption("vector_only");
  await page.getByRole("button", { name: "Query settings" }).click();
  await expect(page.getByRole("checkbox")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
