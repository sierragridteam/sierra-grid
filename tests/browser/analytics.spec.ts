import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// The question exists only in a build that was given a key (docs/architecture.md, "Analytics"):
//   PUBLIC_POSTHOG_KEY=phc_test PUBLIC_POSTHOG_HOSTS=127.0.0.1 PUBLIC_POSTHOG_API_HOST=/ingest pnpm build
const built = readFileSync(new URL("../../dist/index.html", import.meta.url), "utf8");
const withKey = built.includes('class="consent"');

test("a build without a key asks nothing and offers no cookie control", async ({ page }) => {
  test.skip(withKey, "this build has a key");
  await page.goto("/");
  await expect(page.locator(".consent")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cookies" })).toBeHidden();
});

test("the phone drawer keeps focus inside it, whether or not the cookie control is shown", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.route("**/ingest/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto("/");
  if (withKey) await page.getByRole("region", { name: "Cookies" }).getByRole("button", { name: "No cookies" }).click();
  await page.getByRole("button", { name: "Open navigation" }).click();
  const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest(".grid-sidebar")) && (document.activeElement as HTMLElement).offsetParent !== null);
  const sidebar = page.locator(".grid-sidebar");
  await sidebar.locator("a[href]").first().focus();
  await page.keyboard.press("Shift+Tab");
  expect(await inside(), "back from the first link stays in the drawer, on something visible").toBe(true);
  await page.keyboard.press("Tab");
  expect(await inside(), "forward from the last control wraps to the first").toBe(true);
  await expect(sidebar.locator("a[href]").first()).toBeFocused();
});

test("the cookie question is asked once, answered for good and reachable from the sidebar", async ({ page }) => {
  test.skip(!withKey, "this build has no key");
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/posthog/i.test(url.hostname)) elsewhere.push(request.url());
  });
  await page.route("**/ingest/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto("/");
  const question = page.getByRole("region", { name: "Cookies" });
  await expect(question).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).toBe("");
  await question.getByRole("button", { name: "No cookies" }).click();
  await expect(question).toBeHidden();
  expect(await page.evaluate(() => document.cookie)).toContain("sierra_analytics_consent=0");
  // Declined: the answer is all that is kept.
  expect(await page.evaluate(() => document.cookie.split("; ").map((c) => c.split("=")[0]).filter((name) => !name.startsWith("sierra_analytics_consent")))).toEqual([]);
  expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((name) => name.startsWith("ph_")))).toEqual([]);

  // Another page, reached through the router: not asked again, and the control is still there.
  await page.getByRole("link", { name: "Roads", exact: true }).first().click();
  await expect(page).toHaveURL(/\/roads\/$/);
  await expect(question).toBeHidden();
  const control = page.getByRole("button", { name: "Cookies" });
  await control.click();
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Allow" }).click();
  await expect(control).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.cookie)).toContain("sierra_analytics_consent=1");
  expect(elsewhere).toEqual([]);
});
