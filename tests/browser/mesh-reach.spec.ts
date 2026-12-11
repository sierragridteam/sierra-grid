import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { advertReachAnswer, alder, birch, broken, busy, cedar, deliveryAnswer, dogwood, eventsAnswer, expired, harbor, heardFromAnswer, json, keyOf, mockMesh, reachOfAnswer, ready, ridge, summit } from "./mesh-mock";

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
  await expect(page.locator(".reach-stats .stat").nth(1)).toContainText(/5\s*named by inference from a key prefix · 4 more prefixes name no single node/);
  await expect(page.locator("#reach-window")).toHaveText(/^Who hears whom: .+ to .+ PT \(24 whole hours\)\. The hour in progress is not counted\.$/);
  // A name is an inference, said once on the page and on each line of the map.
  await expect(page.locator("#reach-inference")).toHaveText(/A repeater's name here is an inference: .+ is never named or drawn\.$/);
  await expect(page.getByText("A repeater's name here is an inference")).toHaveCount(1);
  // Drawn: a line for each node the service names that shares a position, from the gateway that shares one.
  await expect(page.locator("#reach-drawn")).toContainText("3 links are drawn");
  const drawn = await features(page).allTextContents();
  const lines = drawn.filter((t) => t.includes(" hears "));
  expect(lines.map((t) => t.split(":")[0].trim()).sort()).toEqual(["TEST Ridge Gtwy hears TEST Alder Rptr", "TEST Ridge Gtwy hears TEST Birch Rptr", "TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
  // One repeater under two prefixes is one line, with its packets added up and its signal said.
  expect(lines.find((t) => t.includes("Alder"))).toMatch(/700 packets, SNR 11\.8 dB · RSSI −41 dBm\. The node is named by inference from a key prefix\./);
  // Not drawn: the gateway and the nodes without a position, a node with no report, and every bare prefix.
  for (const absent of ["TEST Harbor Gtwy", "TEST Cedar Rptr", "TEST Expired Node"]) expect(drawn.join("|")).not.toContain(absent);
  // Listed beside the map instead.
  const ridgePanel = page.locator(".reach-gateway").filter({ hasText: "TEST Ridge Gtwy" });
  await expect(ridgePanel.locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(ridgePanel.locator(".reach-list--nodes li").filter({ hasText: "TEST Cedar Rptr" })).toContainText("not drawn: shares no position");
  // The first screen is the map and the chosen node: what each gateway hears is under the map, two abreast.
  const boxes = await page.evaluate(() => ["#reach-map", ".reach-of", ".reach-gateway-cell:nth-child(1)", ".reach-gateway-cell:nth-child(2)"].map((q) => { const r = document.querySelector(q)!.getBoundingClientRect(); return { top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY), left: Math.round(r.left) }; }));
  expect(boxes[2].top, "gateways are under the map").toBeGreaterThanOrEqual(boxes[0].bottom);
  expect(boxes[3].top, "side by side").toBe(boxes[2].top);
  expect(boxes[1].top, "the chosen node is beside the map").toBeLessThan(boxes[0].bottom);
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
  await expect(panel).toContainText("A gateway that cannot be placed is listed here and not drawn.");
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
  // Opened from the address, closing lands on the node's row; opened from a control, on that control.
  await expect(page.locator("#reach-rows").getByRole("link", { name: "TEST Dogwood Rptr" })).toBeFocused();
  const inGateway = page.locator(".reach-gateway").filter({ hasText: "TEST Ridge Gtwy" }).getByRole("link", { name: "TEST Birch Rptr" });
  await inGateway.click();
  await expect(page.locator(".reach-of__answer")).toBeFocused();
  await page.getByRole("link", { name: "Close this node" }).click();
  await expect(inGateway).toBeFocused();
  // A node that cannot be placed is answered and not drawn; one nobody recorded is not "out of reach".
  await page.goto(`/mesh/reach/?node=${keyOf(cedar)}`); await ready(page);
  await expect(page.locator(".reach-of")).toContainText("Not on the map: it shares no position.");
  await expect(features(page).filter({ hasText: "is heard by" })).toHaveCount(0);
  await page.goto(`/mesh/reach/?node=${keyOf(expired)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toHaveText("No gateway recorded its announcements in these hours");
  await expect(page.locator(".reach-of")).toContainText("That is not proof it is out of reach");
  await expect(page.locator(".reach-of")).toContainText("Not on the map: it has no report on record (it may have expired), so no position.");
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
  // Both summaries refuse every time, asking for no wait: the page waits a second all the same, so the tries are not one burst.
  const asked: number[] = [];
  await mockMesh(page, { heardFrom: (route) => { calls++; asked.push(Date.now()); return busy(route, "0"); }, advertReach: (route) => { adverts++; return busy(route, "0"); } });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator(".reach-map__state")).toContainText("The service is busy and did not answer after 4 tries. Who each gateway hears was not read: nothing here means “none”.", { timeout: 15000 });
  expect(calls).toBe(4);
  for (let i = 1; i < asked.length; i++) expect(asked[i] - asked[i - 1], "a second between tries").toBeGreaterThanOrEqual(900);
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
  await expect(page.locator("#reach-drawn")).toHaveText("Where the nodes are could not be read, so nothing is drawn. Nobody is said to share no position; the lists under the map are complete.");
  await expect(page.locator(".reach-gateway").first().locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(page.locator("sierra-geo-map")).toHaveCount(0);
  // Nobody is said to share no position, or singled out as off the map, because the positions were not read.
  await expect(page.locator(".reach-gateway").first()).toContainText("Where the nodes are could not be read, so nothing this gateway hears is drawn. That is not “shares no position”.");
  await expect(page.locator(".reach-gateway .badge")).toHaveCount(0);
  await expect(page.locator("#reach-rows .mesh-beyond")).toHaveCount(0);
  await expect(page.locator("#reach-rows-places")).toContainText("Where the nodes are could not be read");
  await expect(page.locator("#content")).not.toContainText(/This gateway shares no position|not drawn: shares no position|it shares no position/);
  await page.locator("#reach-rows").getByRole("link", { name: "TEST Dogwood Rptr" }).click();
  await expect(page.locator(".reach-of")).toContainText("Not on the map: it could not be placed: where the nodes are could not be read.");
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
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".reach-aside a, .reach-aside button, .reach-gateways a, .reach-nodes a, .mesh-pages a")]
    .filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) })).filter((r) => r.h < 44 || r.w < 44));
  expect(small, "tap targets").toEqual([]);
  // The table's cells keep their labels apart on a phone.
  const cells = await page.locator("#reach-rows tr").first().locator("td").evaluateAll((tds) => tds.map((td) => td.getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.bottom)]));
  for (let i = 1; i < cells.length; i++) expect(cells[i][0], "rows of a card do not overlap").toBeGreaterThanOrEqual(cells[i - 1][1] - 1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("no gateway in the answer is not a zero when the gateways' record is behind or could not be read", async ({ page }) => {
  const empty = () => heardFromAnswer({ radios: [] });
  // Which gateways are reporting could not be read.
  await mockMesh(page, { heardFrom: (route) => json(route, empty()), delivery: (route) => broken(route) });
  await page.goto("/mesh/reach/"); await ready(page);
  const stats = page.locator(".reach-stats .stat");
  await expect(stats.first()).toContainText(/Not known\s*No gateway is in this answer, and whether any gateway is reporting could not be read\. That is not “none heard”\./);
  await expect(stats.nth(1)).toContainText("Not known");
  // Announcements were recorded: that count is the answer's.
  await expect(stats.nth(2)).toContainText(/^\s*Nodes announced\s*6/);
  await expect(page.locator("#content")).not.toContainText(/No gateway recorded a repeated packet/);
  // The record stopped three hours ago: the warning the messages page carries, and the listed gateways as unknown.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, empty()), delivery: (route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() })) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(stats.first()).toContainText(/Not known\s*No gateway is in this answer, and the gateways' record is not current/);
  await expect(page.locator(".reach-warning")).toContainText(/No gateway radio has sent a record since .+ PT\. What the gateways heard after that is not here; that does not mean they heard nothing\./);
  await expect(page.locator(".reach-absent li")).toHaveText([/TEST Ridge Gtwy\s*Not in this answer\. Whether it was listening is not known\./, /TEST Harbor Gtwy\s*Not in this answer/]);
  // Reporting, and nothing in the answer: then it is a zero, and still not "hears nobody".
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, empty()) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(stats.first()).toContainText(/0\s*No gateway recorded a repeated packet in these hours\. That is what was recorded, not “hears nobody”\./);
  await expect(page.locator(".reach-warning")).toHaveCount(0);
  // Nothing announced either: a zero while a gateway is reporting, and not otherwise.
  const noAdverts = () => advertReachAnswer({ nodes: [], totalNodes: 0 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, empty()), advertReach: (route) => json(route, noAdverts()) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(stats.nth(2)).toContainText(/^\s*Nodes announced\s*0\s*nodes whose announcements a gateway recorded/);
  for (const delivery of [(route: import("@playwright/test").Route) => broken(route), (route: import("@playwright/test").Route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() }))]) {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await mockMesh(page, { heardFrom: (route) => json(route, empty()), advertReach: (route) => json(route, noAdverts()), delivery });
    await page.goto("/mesh/reach/"); await ready(page);
    await expect(stats.nth(2)).toContainText(/Not known\s*No node's announcement is in this answer, and /);
    await expect(page.locator(".reach-nodes")).toContainText("that is not “none announced”");
    await expect(page.locator(".reach-stats")).not.toContainText(/\b0\b/);
  }
  // The record is current and every listed gateway is quiet: no zero, and a warning that says why.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, empty()), advertReach: (route) => json(route, noAdverts()), delivery: (route) => json(route, deliveryAnswer({ reporting: [], quiet: [ridge, harbor] })) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(stats.first()).toContainText(/Not known\s*No gateway is in this answer, and no gateway is reporting now\. That is not “none heard”\./);
  await expect(stats.nth(2)).toContainText(/Not known\s*No node's announcement is in this answer, and no gateway is reporting now/);
  await expect(page.locator(".reach-stats")).not.toContainText(/\b0\b/);
  await expect(page.locator(".reach-warning")).toContainText("No gateway radio is reporting now. A gateway with nothing here is not a gateway that hears nobody");
  await expect(page.locator(".reach-absent li")).toHaveCount(2);
});

test("the announcements' own hours are said, a capped count is not a finding, and a cut-short list of positions is said as that", async ({ page }) => {
  const hours = (n: number) => { const d = new Date(); d.setUTCMinutes(0, 0, 0); return new Date(d.getTime() - n * 3_600_000).toISOString(); };
  const events = eventsAnswer();
  await mockMesh(page, {
    advertReach: (route) => json(route, advertReachAnswer({ from: hours(3), windowShortened: true })),
    reachOf: (route) => json(route, reachOfAnswer(expired, { advertsCapped: true, adverts: 2000 })),
    // The list of nodes never ends: the page stops after its pages and says what it did not read.
    events: (route) => json(route, { ...events, events: events.events.filter((e) => e.id !== alder.id), nextPageToken: "more" }),
  });
  await page.goto(`/mesh/reach/?node=${keyOf(expired)}`); await ready(page);
  await expect(page.locator("#reach-adverts-window")).toHaveText(/^The table and “Nodes announced” cover .+ PT \(3 whole hours\)\. The service read fewer hours than asked/);
  await expect(page.locator("#reach-window")).toContainText("(24 whole hours)");
  await expect(page.locator(".reach-stats .stat").nth(2)).toContainText("over fewer hours than asked");
  const panel = page.locator(".reach-of");
  await expect(panel.locator(".reach-of__answer")).toHaveText("No gateway is listed for the announcements that were counted");
  await expect(panel).toContainText("Only its newest 2,000 announcements were counted, so this may be short of the truth");
  await expect(panel).not.toContainText("No gateway recorded its announcements in these hours");
  // Alder is missing from the cut-short list: not placed, and not said to share no position. Cedar is in it without one.
  await expect(page.locator("#reach-drawn")).toContainText("The list of nodes was not read to its end, so some that have a position may be missing from the map.", { timeout: 15000 });
  const ridgePanel = page.locator(".reach-gateway").filter({ hasText: "TEST Ridge Gtwy" });
  await expect(ridgePanel.locator(".reach-list--nodes li").filter({ hasText: "TEST Alder Rptr" })).toContainText("not drawn: could not be placed: the list of nodes was not read to its end");
  await expect(ridgePanel.locator(".reach-list--nodes li").filter({ hasText: "TEST Cedar Rptr" })).toContainText("not drawn: shares no position");
});

test("a row that names a node for a one-byte or shared prefix is listed as a prefix and never drawn", async ({ page }) => {
  const answer = heardFromAnswer();
  const row = (prefix: string, node: typeof alder, candidates: number, packets: number) => ({ ...answer.radios[0].heardFrom[0], prefix, node, candidates, packets });
  answer.radios[0].heardFrom = [row("a1", alder, 1, 500), row("b2b2", birch, 3, 200), row("d4d4", dogwood, 1, 40)] as typeof answer.radios[0]["heardFrom"];
  await mockMesh(page, { heardFrom: (route) => json(route, answer) });
  await page.goto("/mesh/reach/"); await ready(page);
  const ridgePanel = page.locator(".reach-gateway").filter({ hasText: "TEST Ridge Gtwy" });
  await expect(ridgePanel.locator(".reach-list--nodes li")).toHaveText([/TEST Dogwood Rptr/]);
  await expect(ridgePanel.locator(".reach-list--prefixes li")).toHaveText([/a1\s*500 packets\s*one known node's key starts a1, but one byte does not name it/, /b2b2\s*200 packets\s*one of 3 nodes whose key starts b2b2/]);
  const lines = (await features(page).allTextContents()).filter((t) => t.includes(" hears "));
  expect(lines.map((t) => t.split(":")[0].trim())).toEqual(["TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
});

test("a node's or gateway's name is a stranger's text: it wraps on a phone and cannot reverse the line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const flip = String.fromCodePoint(0x202e);
  const wide = { ...alder, name: "W".repeat(64) }, gateway = { ...ridge, name: "M".repeat(64) }, flipped = { ...birch, name: `${flip}rtpR tseT` };
  const heard = heardFromAnswer();
  heard.radios[0].radio = gateway;
  heard.radios[0].heardFrom = heard.radios[0].heardFrom.map((r) => (r.node?.id === alder.id ? { ...r, node: wide } : r.node?.id === birch.id ? { ...r, node: flipped } : r));
  const adverts = advertReachAnswer();
  await mockMesh(page, {
    heardFrom: (route) => json(route, heard),
    advertReach: (route) => json(route, { ...adverts, nodes: adverts.nodes.map((n) => (n.node.id === alder.id ? { ...n, node: wide } : n.node.id === birch.id ? { ...n, node: flipped } : n)) }),
    reachOf: (route) => json(route, { ...reachOfAnswer(wide), radios: reachOfAnswer(wide).radios.map((r) => ({ ...r, radio: gateway })) }),
  });
  await page.goto(`/mesh/reach/?node=${keyOf(alder)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toBeVisible();
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  await expect(page.locator(".reach-gateway")).toHaveCount(2);
  await expect(page.locator("#reach-rows").getByRole("link", { name: "W".repeat(64) })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const wideOnes = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#content *")].filter((e) => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1 && !e.closest("sierra-geo-map") && !e.closest(".table-scroll")).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}`));
  expect(wideOnes).toEqual([]);
  // The override is gone from every name; the name reads as typed, left to right.
  expect(await page.locator("#content").evaluate((e, c) => (e.textContent ?? "").includes(c), flip)).toBe(false);
  await expect(page.locator("#reach-rows").getByRole("link", { name: "rtpR tseT" })).toBeVisible();
});

test("a choice the reader has left stops asking the busy service", async ({ page }) => {
  const asked: string[] = [];
  await mockMesh(page, { reachOf: (route, url) => { asked.push((url.searchParams.get("node") ?? "").replace("meshcore:", "").slice(0, 2)); return busy(route, "1"); } });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  for (const name of ["TEST Alder Rptr", "TEST Birch Rptr", "TEST Dogwood Rptr"]) await page.locator("#reach-rows").getByRole("link", { name }).click();
  await expect(page.locator(".reach-of")).toContainText("The service is busy and did not answer after 4 tries.", { timeout: 20000 });
  // One read for each node left behind; the four tries are the last choice's alone.
  expect(asked.filter((k) => k === "a1").length).toBe(1);
  expect(asked.filter((k) => k === "b2").length).toBe(1);
  expect(asked.filter((k) => k === "d4").length).toBe(4);
});

test("the card over the map is a label; the facts stay in the panel", async ({ page }) => {
  await mockMesh(page);
  await page.goto(`/mesh/reach/?node=${keyOf(dogwood)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toHaveText("2 gateways heard its announcements");
  // The chosen node is selected on the map, so its card shows: a name and a line, no list and no second link to the report.
  const cardOver = page.locator("sierra-geo-map .reach-card");
  await expect(cardOver).toHaveCount(1, { timeout: 15000 });
  await expect(cardOver.locator(".mesh-card__title")).toHaveText("TEST Dogwood Rptr");
  await expect(cardOver.locator("ul, a, dl")).toHaveCount(0);
  await expect(page.locator("sierra-geo-map .reach-list")).toHaveCount(0);
});

test("a name of marks joined by joiners stays one bounded character, and a one-letter name is still 44 px to tap", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = String.fromCodePoint(0x0301), zwj = String.fromCodePoint(0x200d);
  const stacked = { ...alder, name: "Z" + (mark.repeat(4) + zwj).repeat(120) }, short = { ...birch, name: "i" }, gateway = { ...ridge, name: "M" + (mark.repeat(4) + zwj).repeat(120) };
  const swap = <T extends { id: string }>(node: T) => (node.id === alder.id ? stacked : node.id === birch.id ? short : node);
  const heard = heardFromAnswer();
  heard.radios[0].radio = gateway;
  heard.radios[0].heardFrom = heard.radios[0].heardFrom.map((r) => (r.node ? { ...r, node: swap(r.node) } : r));
  const adverts = advertReachAnswer();
  await mockMesh(page, {
    heardFrom: (route) => json(route, heard), advertReach: (route) => json(route, { ...adverts, nodes: adverts.nodes.map((n) => ({ ...n, node: swap(n.node) })) }),
    reachOf: (route) => json(route, { ...reachOfAnswer(stacked), radios: reachOfAnswer(stacked).radios.map((r) => ({ ...r, radio: gateway })) }),
  });
  await page.goto(`/mesh/reach/?node=${keyOf(alder)}`); await ready(page);
  await expect(page.locator(".reach-of__answer")).toBeVisible();
  await expect(page.locator(".reach-gateway")).toHaveCount(2);
  await expect(page.locator("#reach-rows tr")).toHaveCount(6);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  // The chosen node's card title is the bounded name, clipped to its card.
  const title = page.locator(".reach-of").locator("h2, h3").first();
  expect(await title.evaluate((e) => [...(e.textContent ?? "").trim()].length)).toBeLessThanOrEqual(16);
  expect(["clip", "hidden"]).toContain(await title.evaluate((e) => getComputedStyle(e).overflowX));
  // One letter is a link 44 px wide and high, in the table and under its gateway.
  const links = await page.locator(".reach-pick").filter({ hasText: /^i$/ }).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [Math.round(r.width), Math.round(r.height)]));
  expect(links.length).toBe(2);
  for (const [w, h] of links) { expect(w).toBeGreaterThanOrEqual(44); expect(h).toBeGreaterThanOrEqual(44); }
});
