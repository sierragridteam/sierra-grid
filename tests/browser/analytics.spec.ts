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

test("the cookie question is asked once, answered for good and reachable from the sidebar", async ({ page }) => {
  test.skip(!withKey, "this build has no key");
  const posted: string[] = [];
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/ingest/")) posted.push(url.pathname);
    else if (/posthog/i.test(url.hostname)) elsewhere.push(request.url());
  });
  await page.route("**/ingest/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto("/");
  const question = page.getByRole("region", { name: "Cookies" });
  await expect(question).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).toBe("");
  await question.getByRole("button", { name: "No cookies" }).click();
  await expect(question).toBeHidden();
  expect(await page.evaluate(() => document.cookie)).toContain("sierra_analytics_consent=0");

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
