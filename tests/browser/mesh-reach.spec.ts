import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { broken, busy, cedar, deliveryAnswer, dogwood, expired, harbor, heardFromAnswer, json, keyOf, mockMesh, ready, ridge, summit } from "./mesh-mock";

/**
 * Who the gateways hear (/mesh/reach/), against invented data (mesh-mock.ts):
 * what is drawn and what is only listed, a node's reach, and a service that
 * is busy or fails.
 */
const features = (page: import("@playwright/test").Page) => page.locator("sierra-geo-map ul[aria-label='Map features'] li");

test("the map draws a gateway's named, placed nodes; prefixes and the unplaced are listed beside it", async ({ page }) => {
  await mockMesh(page, { delivery: (route) => json(route, deliveryAnswer({ reporting: [ridge, harbor], quiet: [summit] })) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("h1")).toHaveText("Who the gateways hear");
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  await expect(page.locator(".reach-stats .stat").first()).toContainText("TEST Ridge Gtwy · TEST Harbor Gtwy");
  await expect(page.locator(".reach-stats .stat").nth(1)).toContainText(/5\s*named by the service · 4 more prefixes name no single node/);
  await expect(page.locator("#reach-window")).toHaveText(/^.+ to .+ PT \(24 whole hours\)\. The hour in progress is not counted\.$/);
  // Drawn: a line for each node the service names that shares a position, from the gateway that shares one.
  await expect(page.locator("#reach-drawn")).toContainText("3 links are drawn");
  const drawn = await features(page).allTextContents();
  const lines = drawn.filter((t) => t.includes(" hears "));
  expect(lines.map((t) => t.split(":")[0].trim()).sort()).toEqual(["TEST Ridge Gtwy hears TEST Alder Rptr", "TEST Ridge Gtwy hears TEST Birch Rptr", "TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
  // One repeater under two prefixes is one line, with its packets added up and its signal said.
  expect(lines.find((t) => t.includes("Alder"))).toMatch(/700 packets, SNR 11\.8 dB · RSSI −41 dBm/);
  // Not drawn: the gateway and the nodes without a position, a node with no report, and every bare prefix.
  for (const absent of ["TEST Harbor Gtwy", "TEST Cedar Rptr", "TEST Expired Node"]) expect(drawn.join("|")).not.toContain(absent);
  // Listed beside the map instead.
  const ridgePanel = page.locator(".reach-gateway").filter({ hasText: "TEST Ridge Gtwy" });
  await expect(ridgePanel.locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(ridgePanel.locator(".reach-list--nodes li").filter({ hasText: "TEST Cedar Rptr" })).toContainText("shares no position, not drawn");
  await expect(ridgePanel.locator(".reach-list--prefixes li")).toHaveText([/e1\s*180 packets\s*one of 4 nodes whose key starts e1/, /7f\s*22 packets\s*one known node's key starts 7f, but one byte does not name it/, /9d\s*9 packets\s*no node on record has a key starting 9d/]);
  await expect(ridgePanel).toContainText("35 packets came straight from the sender, with no repeater between. Who sent them is never known.");
  const harborPanel = page.locator(".reach-gateway").filter({ hasText: "TEST Harbor Gtwy" });
  await expect(harborPanel.locator(".badge")).toHaveText("Not on the map");
  await expect(harborPanel).toContainText("This gateway shares no position, so nothing it hears is drawn on the map.");
  // A listed gateway that is not reporting is unknown, never "hears nobody".
  await expect(page.locator(".reach-absent li")).toHaveText(/TEST Summit Gtwy\s*Not reporting, so what it hears is unknown\. That is not “hears nobody”\./);
  await expect(page.locator("#content")).toContainText("It says nothing of what a gateway can reach.");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("choosing a node shows which gateways hear its announcements, in the address and on the map", async ({ page }) => {
  await mockMesh(page);
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator(".reach-of")).toContainText("Choose a node on the map or in the lists");
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  await expect(page.locator("#reach-rows tr").filter({ hasText: "TEST Cedar Rptr" })).toContainText("not on the map");
  await page.locator("#reach-rows").getByRole("link", { name: "TEST Dogwood Rptr" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("node")).toBe(keyOf(dogwood));
  const panel = page.locator(".reach-of");
  await expect(panel.locator(".reach-of__answer")).toHaveText("2 gateways heard its announcements");
  await expect(panel.locator(".reach-of__answer")).toBeFocused();
  await expect(panel.locator(".reach-list li")).toHaveText([/TEST Ridge Gtwy\s*through 1 to 4 repeaters, typically 2 · 6 announcements/, /TEST Harbor Gtwy\s*through 7 to 12 repeaters, typically 9 · 3 announcements/]);
  await expect(panel).toContainText("It says nothing of whether a gateway's own transmissions reach the node.");
  await expect(panel).toContainText("A gateway that shares no position is listed here and not drawn.");
  // The reach is a line to the gateway that can be placed, and it is said not to be the route.
  await expect(features(page).filter({ hasText: "TEST Dogwood Rptr is heard by TEST Ridge Gtwy" })).toHaveText(/The line is not the route its packets took\./);
  await expect(features(page).filter({ hasText: "is heard by TEST Harbor Gtwy" })).toHaveCount(0);
  await expect(page.locator("#reach-rows tr.is-selected")).toContainText("TEST Dogwood Rptr");
  // The address opens the same node; closing clears it.
  await page.goto(`/mesh/reach/?node=${keyOf(dogwood)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toHaveText("2 gateways heard its announcements");
  await page.getByRole("link", { name: "Close this node" }).click();
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(page.locator(".reach-of")).toContainText("Choose a node");
  // A node that cannot be placed is answered and not drawn; one nobody recorded is not "out of reach".
  await page.goto(`/mesh/reach/?node=${keyOf(cedar)}`); await ready(page);
  await expect(page.locator(".reach-of")).toContainText("It shares no position (or its report has expired), so it is not on the map.");
  await expect(features(page).filter({ hasText: "is heard by" })).toHaveCount(0);
  await page.goto(`/mesh/reach/?node=${keyOf(expired)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toHaveText("No gateway recorded its announcements in these hours");
  await expect(page.locator(".reach-of")).toContainText("That is not proof it is out of reach");
  // A malformed node is dropped from the address.
  await page.goto("/mesh/reach/?node=nonsense"); await ready(page);
  expect(new URL(page.url()).search).toBe("");
});

test("a busy service is waited for and asked again, and the answer then shows", async ({ page }) => {
  let calls = 0;
  await mockMesh(page, { heardFrom: (route) => (++calls <= 2 ? busy(route, "1") : json(route, heardFromAnswer())) });
  await page.goto("/mesh/reach/"); await ready(page);
  // The page is up while it waits, says it is waiting, and claims nothing meanwhile.
  await expect(page.locator(".reach-map__state")).toContainText(/The service is busy\. Asking again for who each gateway hears in 1 second \(try [23] of 4\)\./);
  await expect(page.locator(".reach-stats .stat").first()).toContainText("…");
  await expect(page.locator(".reach-gateway")).toHaveCount(0);
  await expect(page.locator(".reach-gateway")).toHaveCount(2, { timeout: 15000 });
  expect(calls).toBe(3);
  await expect(page.locator(".reach-map__state")).toHaveCount(0);
  await expect(page.locator("#reach-drawn")).toContainText("3 links are drawn");
});

test("a service that stays busy is said to be busy after four tries, never shown as nothing heard", async ({ page }) => {
  let calls = 0, adverts = 0;
  // Both summaries refuse every time, asking for no wait.
  await mockMesh(page, { heardFrom: (route) => { calls++; return busy(route, "0"); }, advertReach: (route) => { adverts++; return busy(route, "0"); } });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator(".reach-map__state")).toContainText("The service is busy and did not answer after 4 tries. Who each gateway hears was not read: nothing here means “none”.", { timeout: 15000 });
  expect(calls).toBe(4);
  await expect(page.locator(".reach-nodes")).toContainText("The service is busy and did not answer after 4 tries.");
  expect(adverts).toBe(4);
  await expect(page.locator(".reach-stats .stat").first()).toContainText("Not known");
  await expect(page.locator(".reach-stats .stat").nth(2)).toContainText("Not known");
  await expect(page.locator("#content")).not.toContainText(/No gateway recorded|hears nobody|0 links|No link can be drawn/);
  await expect(page.locator("#reach-rows tr")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(calls, "it does not go on asking by itself").toBe(4);
  // Asking again is the reader's choice, and works once the service answers.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page);
  await page.locator(".reach-map__state").getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".reach-gateway")).toHaveCount(2);
});

test("a source that failed says so, and the rest of the page stands", async ({ page }) => {
  await mockMesh(page, { heardFrom: (route) => broken(route), reachOf: (route) => broken(route) });
  await page.goto(`/mesh/reach/?node=${keyOf(dogwood)}`); await ready(page);
  await expect(page.locator(".reach-map__state")).toContainText("Who each gateway hears could not be read. Nothing here means “none”.");
  await expect(page.locator(".reach-of")).toContainText("This node's reach could not be read. Nothing here means “none”.");
  await expect(page.locator(".reach-of").getByRole("button", { name: "Try again" })).toBeVisible();
  // The announcements were read all the same.
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  await expect(page.locator("#content")).not.toContainText(/No gateway recorded its announcements|hears nobody/);
  // Where the nodes are could not be read: the lists are whole and nothing is drawn.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { events: (route) => broken(route) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-drawn")).toHaveText("Where the nodes are could not be read, so nothing is drawn. The lists beside the map are complete.");
  await expect(page.locator(".reach-gateway").first().locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(page.locator("sierra-geo-map")).toHaveCount(0);
  // The announcements failed: the table says so and the map stands.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { advertReach: (route) => broken(route) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator(".reach-nodes")).toContainText("Whose announcements were recorded could not be read. Nothing here means “none”.");
  await expect(page.locator("#reach-drawn")).toContainText("3 links are drawn");
});

test("a phone: the map, then the lists; nothing scrolls sideways and what can be tapped is 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMesh(page);
  await page.goto(`/mesh/reach/?node=${keyOf(dogwood)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toBeVisible();
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".reach-aside a, .reach-aside button, .reach-nodes a, .mesh-pages a")]
    .filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) })).filter((r) => r.h < 44 || r.w < 44));
  expect(small, "tap targets").toEqual([]);
  // The table's cells keep their labels apart on a phone.
  const cells = await page.locator("#reach-rows tr").first().locator("td").evaluateAll((tds) => tds.map((td) => td.getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.bottom)]));
  for (let i = 1; i < cells.length; i++) expect(cells[i][0], "rows of a card do not overlap").toBeGreaterThanOrEqual(cells[i - 1][1] - 1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
