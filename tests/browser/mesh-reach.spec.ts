import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { alder, birch, broken, busy, cedar, deliveryAnswer, dogwood, eventsAnswer, expired, harbor, heardFromAnswer, json, keyOf, mockMesh, nodeEvent, reachOfAnswer, ready, ridge, summit } from "./mesh-mock";

/**
 * What a gateway hears (/mesh/reach/?gateway=), reached from the gateway list
 * of the Mesh page, and which gateways hear a node, in that node's report.
 * Against invented data (mesh-mock.ts): what is drawn and what is only
 * listed, a gateway with no record, and a service that is busy or fails.
 */
const features = (page: import("@playwright/test").Page) => page.locator("sierra-geo-map ul[aria-label='Map features'] li");
const of = (node: { id: string }) => `/mesh/reach/?gateway=${keyOf(node)}`;

test("the Mesh page leads to each gateway's page from its row, and to messages and packets from where it speaks of traffic", async ({ page, request }) => {
  await mockMesh(page);
  await page.goto("/mesh/"); await ready(page);
  // No strip of sibling pages in the header: one onward link, as before.
  await expect(page.locator(".grid-hero a")).toHaveText(["Follow a packet to the gateways"]);
  await expect(page.locator(".mesh-pages")).toHaveCount(0);
  await expect(page.locator(".mesh-traffic").getByRole("link", { name: "Messages on public channels" })).toHaveAttribute("href", "/mesh/messages/");
  await expect(page.locator(".mesh-relay").getByRole("link", { name: "Packets the gateways heard" })).toHaveAttribute("href", "/mesh/packets/");
  // Each gateway in the list leads to what it hears; its name still opens its report.
  const row = page.locator(".mesh-relay__table tbody tr").filter({ hasText: "TEST Ridge Gtwy" });
  await expect(row.locator("th a")).toHaveAttribute("href", new RegExp(`record=meshcore(%3A|:)${keyOf(ridge)}`));
  await expect(page.locator(".mesh-relay__hears a")).toHaveCount(2);
  await expect(row.locator(".mesh-relay__hears a")).toHaveText("What it hears: TEST Ridge Gtwy");
  await row.locator(".mesh-relay__hears a").click();
  await ready(page);
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(of(ridge));
  await expect(page.locator("h1")).toHaveText("What TEST Ridge Gtwy hears");
  // The way back is the trail.
  await expect(page.locator("#trail a")).toHaveText("Mesh network");
  await expect(page.locator(".grid-hero a")).toHaveCount(0);
  // The Mesh page is indexed: what it prerenders holds no message and no sender.
  const body = await (await request.get("/mesh/")).text();
  expect(body).not.toMatch(/class="message"|message__text|Tester \d/);
});

test("a gateway's page: the map of its named, placed repeaters, their list, and the prefixes as a short second list", async ({ page }) => {
  await mockMesh(page);
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator("h1")).toHaveText("What TEST Ridge Gtwy hears");
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  // One sentence of caveat above the map; the rest is one short block.
  await expect(page.locator(".grid-hero")).toContainText("The repeaters this gateway radio received packets from directly: what it heard, never what it can reach.");
  await expect(page.locator(".reach-how dt")).toHaveText(["One way", "Names are inferred", "Lines", "Missing"]);
  await expect(page.locator("#reach-window")).toHaveText(/^.+ to .+ PT \(24 whole hours\)\. The hour in progress is not counted\.$/);
  // Drawn: this gateway and a line to each repeater the service names that shares a position. Nothing of the other gateway.
  await expect(page.locator("#reach-drawn")).toHaveText("3 lines drawn, to the named repeaters that share a position.");
  const drawn = await features(page).allTextContents();
  const lines = drawn.filter((t) => t.includes(" hears "));
  expect(lines.map((t) => t.split(":")[0].trim()).sort()).toEqual(["TEST Ridge Gtwy hears TEST Alder Rptr", "TEST Ridge Gtwy hears TEST Birch Rptr", "TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
  expect(lines.find((t) => t.includes("Alder"))).toMatch(/700 packets, SNR 11\.8 dB · RSSI −41 dBm\. The node is named by inference from a key prefix\./);
  for (const absent of ["TEST Harbor Gtwy", "TEST Cedar Rptr", "TEST Elm Rptr"]) expect(drawn.join("|")).not.toContain(absent);
  // Listed: every named repeater, each leading to its own report; the one without a position says why it is not drawn.
  const list = page.locator(".reach-gateway");
  await expect(list).toHaveCount(1);
  await expect(list.locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(list.locator(".reach-list--nodes li").filter({ hasText: "TEST Cedar Rptr" })).toContainText("not drawn: shares no position");
  await expect(list.getByRole("link", { name: "TEST Dogwood Rptr" })).toHaveAttribute("href", new RegExp(`/events/\\?.*record=meshcore(%3A|:)${keyOf(dogwood)}`));
  await expect(list.locator(".reach-list--prefixes li")).toHaveText([/e1\s*180 packets\s*one of 4 nodes whose key starts e1/, /7f\s*22 packets\s*one known node's key starts 7f, but one byte does not name it/, /9d\s*9 packets\s*no node on record has a key starting 9d/]);
  await expect(list.locator("details")).toHaveCount(0);
  await expect(list).toContainText("35 more packets came straight from a sender, who is never known.");
  // No node chooser and no table of announced nodes.
  await expect(page.locator("#reach-rows, .reach-nodes, .reach-of")).toHaveCount(0);
  // The other gateway is one step away, by the control the explorer already uses for a choice of one.
  await page.getByRole("radio", { name: "TEST Harbor Gtwy" }).check();
  await expect.poll(() => new URL(page.url()).search).toBe(`?gateway=${keyOf(harbor)}`);
  await ready(page);
  await expect(page.locator("h1")).toHaveText("What TEST Harbor Gtwy hears");
  await expect(page.locator(".reach-gateway .badge")).toHaveText("Not on the map");
  await expect(page.locator("#reach-drawn")).toHaveText("This gateway shares no position, so nothing is drawn. What it heard is listed.");
  await expect(page.locator(".reach-list--nodes li")).toHaveText([/TEST Elm Rptr/]);
  await expect(page.locator("sierra-geo-map")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("many prefixes fold away after the first few", async ({ page }) => {
  const answer = heardFromAnswer();
  const row = answer.radios[0].heardFrom.find((r) => r.prefix === "e1")!;
  answer.radios[0].heardFrom = [...answer.radios[0].heardFrom, ...["11", "22", "33", "44", "55", "66"].map((prefix, i) => ({ ...row, prefix, packets: 8 - i, candidates: 2 }))];
  await mockMesh(page, { heardFrom: (route) => json(route, answer) });
  await page.goto(of(ridge)); await ready(page);
  const card = page.locator(".reach-gateway");
  await expect(card.locator("> .card__body > .reach-list--prefixes li, .reach-sub + .reach-list--prefixes li")).toHaveCount(4);
  const more = card.locator("details.reach-more");
  await expect(more.locator("summary")).toHaveText("Show 5 more");
  await expect(more.locator("li").first()).toBeHidden();
  await more.locator("summary").click();
  await expect(more.locator("li")).toHaveCount(5);
  await expect(more.locator("li").first()).toBeVisible();
});

test("without a gateway the page is the list of gateways, and an old link to a node lands on that node's report", async ({ page }) => {
  await mockMesh(page, { delivery: (route) => json(route, deliveryAnswer({ reporting: [ridge, harbor], quiet: [summit] })) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("h1")).toHaveText("What the gateways hear");
  await expect(page.locator("#reach-choices li")).toHaveText([
    /TEST Ridge Gtwy\s*4 repeaters heard directly · 3 prefixes that name no single node/,
    /TEST Harbor Gtwy\s*1 repeater heard directly · 1 prefix that names no single node/,
    // A listed gateway that is not reporting is unknown, never "hears nobody".
    /TEST Summit Gtwy\s*TEST Summit Gtwy has not reported what it hears since .+ PT\. What it hears now is unknown, not nothing\./,
  ]);
  await expect(page.locator("sierra-geo-map, .reach-how")).toHaveCount(0);
  await page.locator("#reach-choices").getByRole("link", { name: "TEST Harbor Gtwy" }).click();
  await ready(page);
  expect(new URL(page.url()).search).toBe(`?gateway=${keyOf(harbor)}`);
  // A malformed gateway is dropped from the address.
  await page.goto("/mesh/reach/?gateway=nonsense"); await ready(page);
  await expect(page.locator("h1")).toHaveText("What the gateways hear");
  // The old address of a node's reach: that is in the node's report now.
  await page.goto(`/mesh/reach/?node=${keyOf(dogwood)}`);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/events/");
  expect(new URL(page.url()).searchParams.get("record")).toBe(dogwood.id);
  await expect(page.locator(".report-heard__answer")).toHaveText("2 gateways heard its announcements", { timeout: 20000 });
});

const peak = { id: `meshcore:${"0d".repeat(32)}`, name: "TEST Peak Gtwy", placeIds: [] as string[] };
/** A gateway radio as the monitors' readings list it (so the Mesh page lists it), which no gateway record names. */
const monitored = (node: typeof peak) => { const e = nodeEvent(ridge); return { ...e, id: node.id, headline: node.name, mesh: { ...e.mesh, publicKey: keyOf(node), name: node.name } }; };
const withGateways = (...nodes: (typeof peak)[]) => { const a = eventsAnswer(); return { ...a, events: [...a.events, ...nodes.map(monitored)] }; };
const slow = (ms: number, answer: () => unknown) => async (route: import("@playwright/test").Route) => { await new Promise((done) => setTimeout(done, ms)); return json(route, answer()); };

test("a gateway the Mesh page lists is named here too, and one with no record is unknown by name, never a zero", async ({ page }) => {
  // The monitors read three gateways; the gateways' record and the answer hold two.
  await mockMesh(page, { events: (route) => json(route, withGateways(peak)) });
  await page.goto("/mesh/"); await ready(page);
  await expect(page.locator(".mesh-relay__hears a")).toHaveCount(3);
  await page.locator(".mesh-relay__table tbody tr").filter({ hasText: "TEST Peak Gtwy" }).locator(".mesh-relay__hears a").click();
  await ready(page);
  expect(new URL(page.url()).search).toBe(`?gateway=${keyOf(peak)}`);
  await expect(page.locator("h1")).toHaveText("What TEST Peak Gtwy hears");
  await expect(page.locator("#reach-statement")).toHaveText(/Not known\s*TEST Peak Gtwy has not reported what it hears: it is not in the gateways' record\. What it hears is unknown, not nothing\./);
  await expect(page.locator(".reach-gateway, sierra-geo-map")).toHaveCount(0);
  await expect(page.locator("#content")).not.toContainText(/\b0 (repeaters|packets)\b|hears nothing|this gateway hears/i);
  // The switch and the list of gateways name the same three.
  await expect(page.locator(".reach-switch .segmented__option")).toHaveText(["TEST Ridge Gtwy", "TEST Harbor Gtwy", "TEST Peak Gtwy"]);
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-choices .reach-choice")).toHaveText(["TEST Ridge Gtwy", "TEST Harbor Gtwy", "TEST Peak Gtwy"]);
  // Listed in the record and not reporting: when it last did.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { delivery: (route) => json(route, deliveryAnswer({ reporting: [ridge, harbor], quiet: [summit] })) });
  await page.goto(of(summit)); await ready(page);
  await expect(page.locator("h1")).toHaveText("What TEST Summit Gtwy hears");
  await expect(page.locator("#reach-statement")).toHaveText(/Not known\s*TEST Summit Gtwy has not reported what it hears since .+ PT\. What it hears now is unknown, not nothing\./);
  // Reporting, with nothing in the answer: that is what was recorded, and it is headed so.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, { ...heardFromAnswer(), radios: heardFromAnswer().radios.slice(0, 1) }) });
  await page.goto(of(harbor)); await ready(page);
  await expect(page.locator("#reach-statement")).toHaveText(/Recorded nothing in these hours\s*Reporting, and recorded nothing it could name a last repeater for in these hours\. That is not “hears nobody”\./);
  await expect(page.locator(".reach-warning")).toHaveCount(0);
  // The record stopped three hours ago: nothing is concluded, and the page says the record is not current.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, { ...heardFromAnswer(), radios: [] }), delivery: (route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() })) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator(".reach-warning")).toContainText(/No gateway radio has sent a record since .+ PT\. What the gateways heard after that is not here; that does not mean they heard nothing\./);
  await expect(page.locator("#reach-statement")).toHaveText(/Not known\s*Not in the answer for these hours\. The gateways' record is not current, so nothing is concluded\./);
  // Every listed gateway is quiet while the record is current: a warning, and the list of gateways claims nothing.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, { ...heardFromAnswer(), radios: [] }), delivery: (route) => json(route, deliveryAnswer({ reporting: [], quiet: [ridge, harbor] })) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator(".reach-warning")).toContainText("No gateway radio is reporting now. A gateway with nothing here is not a gateway that hears nobody.");
  await expect(page.locator("#reach-choices li")).toHaveText([/TEST Ridge Gtwy has not reported what it hears since/, /TEST Harbor Gtwy has not reported what it hears since/]);
});

test("a key that is no gateway is not called one: a repeater goes to its report, a stranger to the list of gateways", async ({ page }) => {
  await mockMesh(page);
  await page.goto(of(alder));
  await expect.poll(() => new URL(page.url()).pathname).toBe("/events/");
  expect(new URL(page.url()).searchParams.get("record")).toBe(alder.id);
  await page.goto(`/mesh/reach/?gateway=${"f".repeat(64)}`);
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe("/mesh/reach/");
  await expect(page.locator("h1")).toHaveText("What the gateways hear");
  // While the lists are read the key is nobody's gateway yet: the title claims nothing.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { events: slow(1500, eventsAnswer) });
  await page.goto(of(alder)); await ready(page);
  await expect(page.locator("h1")).toHaveText("What a gateway hears");
  await expect(page.locator("#reach-statement")).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/events/");
  // A list that could not be read: whether it is a gateway is not known, and the reader is not sent anywhere on a guess.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { delivery: (route) => broken(route) });
  await page.goto(`/mesh/reach/?gateway=${"f".repeat(64)}`); await ready(page);
  await expect(page.locator("#reach-statement")).toHaveText(/Not known\s*This radio is not in the answer for these hours, and not every list of gateways could be read, so whether it is a gateway is not known\./);
  await expect(page.locator("h1")).toHaveText("What a gateway hears");
  expect(new URL(page.url()).search).toBe(`?gateway=${"f".repeat(64)}`);
});

test("an empty list of gateways concludes only from reads that came back", async ({ page }) => {
  const none = () => ({ ...heardFromAnswer(), radios: [] });
  const nobody = () => ({ ...eventsAnswer(), events: eventsAnswer().events.filter((e) => e.id !== ridge.id && e.id !== harbor.id) });
  const empty = () => deliveryAnswer({ reporting: [], quiet: [] });
  // The gateways' record is still being read: nothing is said yet.
  await mockMesh(page, { heardFrom: (route) => json(route, none()), events: (route) => json(route, nobody()), delivery: slow(1500, empty) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-window")).toBeVisible();
  await expect(page.locator("#reach-none")).toHaveCount(0);
  await expect(page.locator("#content")).not.toContainText("none is listed");
  // Read, current and empty: no gateway reporting is the warning, and nothing is concluded.
  await expect(page.locator("#reach-none")).toHaveText("No gateway is in the answer for these hours. Nothing is concluded from that.");
  // It failed: said as that.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, none()), events: (route) => json(route, nobody()), delivery: (route) => broken(route) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-none")).toHaveText("No gateway is in the answer for these hours, and the gateways' record could not be read. Nothing is concluded from that.");
  // The list of radios failed.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { heardFrom: (route) => json(route, none()), events: (route) => broken(route), delivery: (route) => json(route, { ...deliveryAnswer(), receivers: [] }) });
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-none")).toHaveText("No gateway is in the answer for these hours, and the list of radios could not be read. Nothing is concluded from that.");
  await expect(page.locator("#content")).not.toContainText("none is listed");
});

test("nothing is said about positions until they are read", async ({ page }) => {
  await mockMesh(page, { events: slow(2000, eventsAnswer) });
  await page.goto(of(harbor)); await ready(page);
  // The list is up from the answer; where the nodes are is still being read.
  await expect(page.locator(".reach-list--nodes li")).toHaveText([/TEST Elm Rptr/]);
  await expect(page.locator(".reach-gateway .badge, #reach-drawn")).toHaveCount(0);
  await expect(page.locator("#content")).not.toContainText(/not drawn|no position|Not on the map/);
  // Read: this gateway shares none, and now that is said.
  await expect(page.locator(".reach-gateway .badge")).toHaveText("Not on the map");
  await expect(page.locator("#reach-drawn")).toHaveText("This gateway shares no position, so nothing is drawn. What it heard is listed.");
});

test("the gateway switch on a phone: 44 px choices that wrap and cut long names, and a link to the list when there are many", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `meshcore:${(i + 16).toString(16).padStart(2, "0").repeat(32)}`, name: String.fromCharCode(65 + i).repeat(64), placeIds: [] as string[] }));
  await mockMesh(page, { events: (route) => json(route, withGateways(...many(3))) });
  await page.goto(of(ridge)); await ready(page);
  const options = page.locator(".reach-switch .segmented__option");
  await expect(options).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  for (const box of await options.evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, right: r.right })))) {
    expect(box.h).toBeGreaterThanOrEqual(44); expect(box.w).toBeGreaterThanOrEqual(44); expect(box.right).toBeLessThanOrEqual(390);
  }
  await options.nth(1).click();
  await expect.poll(() => new URL(page.url()).search).toBe(`?gateway=${keyOf(harbor)}`);
  // Twelve gateways: no row of buttons, a link to the list.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { events: (route) => json(route, withGateways(...many(10))) });
  await page.goto(of(ridge)); await ready(page);
  const link = page.locator(".reach-switch").getByRole("link", { name: "Another gateway" });
  await expect(link).toBeVisible();
  await expect(page.locator(".reach-switch .segmented")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.click(); await ready(page);
  await expect(page.locator("#reach-choices li")).toHaveCount(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("a busy service is waited for and asked again, then said to be busy; nothing is shown as nothing heard", async ({ page }) => {
  let calls = 0;
  await mockMesh(page, { heardFrom: (route) => (++calls <= 2 ? busy(route, "1") : json(route, heardFromAnswer())) });
  await page.goto(of(ridge)); await ready(page);
  // The page is up while it waits, says it is waiting, and claims nothing meanwhile.
  await expect(page.locator(".reach-state")).toContainText(/The service is busy\. Asking again for what this gateway hears in 1 second \(try [23] of 4\)\./);
  await expect(page.locator(".reach-gateway, #reach-statement")).toHaveCount(0);
  await expect(page.locator(".reach-gateway")).toHaveCount(1, { timeout: 15000 });
  expect(calls).toBe(3);
  await expect(page.locator(".reach-state")).toHaveCount(0);
  // It refuses every time, asking for no wait: the page waits a second all the same, so the tries are not one burst.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const asked: number[] = [];
  await mockMesh(page, { heardFrom: (route) => { asked.push(Date.now()); return busy(route, "0"); } });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator(".reach-state")).toContainText("The service is busy and did not answer after 4 tries. What this gateway hears was not read: nothing here means “none”.", { timeout: 15000 });
  expect(asked.length).toBe(4);
  for (let i = 1; i < asked.length; i++) expect(asked[i] - asked[i - 1], "a second between tries").toBeGreaterThanOrEqual(900);
  await expect(page.locator("#content")).not.toContainText(/Not reporting|Recorded nothing|No record for this gateway|hears nobody/);
  await page.waitForTimeout(1500);
  expect(asked.length, "it does not go on asking by itself").toBe(4);
  // Asking again is the reader's choice, and works once the service answers.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page);
  await page.locator(".reach-state").getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".reach-gateway")).toHaveCount(1);
});

test("a source that failed says so: the answer, or where the nodes are", async ({ page }) => {
  await mockMesh(page, { heardFrom: (route) => broken(route) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator(".reach-state")).toContainText("What this gateway hears could not be read. Nothing here means “none”.");
  await expect(page.locator("#reach-statement, .reach-gateway")).toHaveCount(0);
  // Where the nodes are could not be read: the list is whole, nothing is drawn, and nobody is said to share no position.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { events: (route) => broken(route) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator("#reach-drawn")).toHaveText("Where the nodes are could not be read, so nothing is drawn. Nobody is said to share no position; the list is complete.");
  await expect(page.locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(page.locator("sierra-geo-map, .reach-gateway .badge")).toHaveCount(0);
  await expect(page.locator("#content")).not.toContainText(/This gateway shares no position|not drawn: shares no position/);
  // The list of nodes never ends: the page stops after its pages and says what it did not read.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const events = eventsAnswer();
  await mockMesh(page, { events: (route) => json(route, { ...events, events: events.events.filter((e) => e.id !== alder.id), nextPageToken: "more" }) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator("#reach-drawn")).toContainText("The list of nodes was not read to its end, so some that have a position may be missing from the map.", { timeout: 15000 });
  await expect(page.locator(".reach-list--nodes li").filter({ hasText: "TEST Alder Rptr" })).toContainText("not drawn: could not be placed: the list of nodes was not read to its end");
  await expect(page.locator(".reach-list--nodes li").filter({ hasText: "TEST Cedar Rptr" })).toContainText("not drawn: shares no position");
});

test("a row that names a node for a one-byte or shared prefix is listed as a prefix and never drawn", async ({ page }) => {
  const answer = heardFromAnswer();
  const row = (prefix: string, node: typeof alder, candidates: number, packets: number) => ({ ...answer.radios[0].heardFrom[0], prefix, node, candidates, packets });
  answer.radios[0].heardFrom = [row("a1", alder, 1, 500), row("b2b2", birch, 3, 200), row("d4d4", dogwood, 1, 40)] as typeof answer.radios[0]["heardFrom"];
  await mockMesh(page, { heardFrom: (route) => json(route, answer) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator(".reach-list--nodes li")).toHaveText([/TEST Dogwood Rptr/]);
  await expect(page.locator(".reach-list--prefixes li")).toHaveText([/a1\s*500 packets\s*one known node's key starts a1, but one byte does not name it/, /b2b2\s*200 packets\s*one of 3 nodes whose key starts b2b2/]);
  const lines = (await features(page).allTextContents()).filter((t) => t.includes(" hears "));
  expect(lines.map((t) => t.split(":")[0].trim())).toEqual(["TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
});

test("a phone: names typed by strangers wrap or are bounded, nothing scrolls sideways, and what can be tapped is 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = String.fromCodePoint(0x0301), zwj = String.fromCodePoint(0x200d), flip = String.fromCodePoint(0x202e);
  const wide = { ...alder, name: "W".repeat(64) }, short = { ...birch, name: "i" }, flipped = { ...dogwood, name: `${flip}rtpR tseT` };
  const gateway = { ...ridge, name: "M" + (mark.repeat(4) + zwj).repeat(120) }, second = { ...harbor, name: "N".repeat(64) };
  const swap = <T extends { id: string }>(node: T) => (node.id === alder.id ? wide : node.id === birch.id ? short : node.id === dogwood.id ? flipped : node);
  const heard = heardFromAnswer();
  heard.radios[0].radio = gateway; heard.radios[1].radio = second;
  heard.radios[0].heardFrom = heard.radios[0].heardFrom.map((r) => (r.node ? { ...r, node: swap(r.node) } : r));
  await mockMesh(page, { heardFrom: (route) => json(route, heard) });
  await page.goto(of(ridge)); await ready(page);
  await expect(page.locator(".reach-list--nodes li")).toHaveCount(4);
  await expect(page.locator("#reach-drawn")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  // The title is the bounded name: one drawn character, however many marks and joiners were typed.
  expect(await page.locator("h1").evaluate((e) => [...(e.textContent ?? "")].length)).toBeLessThanOrEqual("What  hears".length + 16);
  // The override is gone from every name; the name reads as typed, left to right.
  expect(await page.locator("#content").evaluate((e, c) => (e.textContent ?? "").includes(c), flip)).toBe(false);
  await expect(page.locator(".reach-list--nodes").getByRole("link", { name: "rtpR tseT" })).toBeVisible();
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#content a, #content button, #content summary, #content label")]
    .filter((e) => e.offsetParent && !e.closest("sierra-geo-map")).map((e) => ({ text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) })).filter((r) => r.h < 44 || r.w < 44));
  expect(small, "tap targets").toEqual([]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The list of gateways holds the same names without a sideways scroll.
  await page.goto("/mesh/reach/"); await ready(page);
  await expect(page.locator("#reach-choices li")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("a node's report says which gateways hear its announcements, and each leads to what that gateway hears", async ({ page }) => {
  await mockMesh(page);
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(dogwood.id)}`); await ready(page);
  const block = page.locator(".report-block").filter({ has: page.getByRole("heading", { name: "Heard by gateways" }) });
  await expect(block.locator(".report-heard__answer")).toHaveText("2 gateways heard its announcements", { timeout: 20000 });
  await expect(block.locator(".report-heard__list li")).toHaveText([/TEST Ridge Gtwy\s*through 1 to 4 repeaters, typically 2 · 6 announcements/, /TEST Harbor Gtwy\s*through 7 to 12 repeaters, typically 9 · 3 announcements/]);
  await expect(block).toContainText("This is the node being heard. It says nothing of whether a gateway's transmissions reach it.");
  await expect(block).toContainText(/PT \(24 whole hours\)/);
  await expect(block.getByRole("link", { name: "TEST Harbor Gtwy" })).toHaveAttribute("href", of(harbor));
  await block.getByRole("link", { name: "TEST Ridge Gtwy" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(of(ridge));
  await expect(page.locator("h1")).toHaveText("What TEST Ridge Gtwy hears");
});

test("the heard-by block waits for a busy service a bounded number of times, and never calls a node out of reach", async ({ page }) => {
  // Nobody recorded it.
  await mockMesh(page, { reachOf: (route) => json(route, reachOfAnswer(cedar, { radios: [] })) });
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(cedar.id)}`); await ready(page);
  const block = page.locator(".report-block").filter({ has: page.getByRole("heading", { name: "Heard by gateways" }) });
  await expect(block.locator(".report-heard__answer")).toHaveText("No gateway recorded its announcements in these hours", { timeout: 20000 });
  await expect(block).toContainText("That is not proof it is out of reach");
  // A capped count with nobody listed is not a finding.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { reachOf: (route) => json(route, reachOfAnswer(cedar, { radios: [], advertsCapped: true, adverts: 2000 })) });
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(cedar.id)}`); await ready(page);
  await expect(block.locator(".report-heard__answer")).toHaveText("No gateway is listed for the announcements that were counted", { timeout: 20000 });
  await expect(block).toContainText("so this may be short of the truth");
  // Busy every time: four tries a second apart, then it says so and offers to ask again.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const asked: number[] = [];
  await mockMesh(page, { reachOf: (route) => { asked.push(Date.now()); return busy(route, "0"); } });
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(cedar.id)}`); await ready(page);
  await expect(block).toContainText("The service is busy and did not answer after 4 tries. Which gateways hear this node was not read: nothing here means “none”.", { timeout: 20000 });
  expect(asked.length).toBe(4);
  for (let i = 1; i < asked.length; i++) expect(asked[i] - asked[i - 1]).toBeGreaterThanOrEqual(900);
  await expect(block).not.toContainText(/No gateway recorded|out of reach/);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page);
  await block.getByRole("button", { name: "Try again" }).click();
  await expect(block.locator(".report-heard__answer")).toHaveText("1 gateway heard its announcements");
  // A failed read is said as that.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { reachOf: (route) => broken(route) });
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(expired.id)}`); await ready(page);
  await expect(page.locator("#content")).not.toContainText("No gateway recorded its announcements");
});

test("a report the reader has left stops asking the busy service", async ({ page }) => {
  const asked: string[] = [];
  await mockMesh(page, { reachOf: (route, url) => { asked.push((url.searchParams.get("node") ?? "").replace("meshcore:", "").slice(0, 2)); return busy(route, "1"); } });
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(alder.id)}`); await ready(page);
  await expect.poll(() => asked.filter((k) => k === "a1").length).toBe(1);
  await page.goto(`/events/?layer=MESH&record=${encodeURIComponent(dogwood.id)}`); await ready(page);
  const block = page.locator(".report-block").filter({ has: page.getByRole("heading", { name: "Heard by gateways" }) });
  await expect(block).toContainText("The service is busy and did not answer after 4 tries.", { timeout: 20000 });
  expect(asked.filter((k) => k === "a1").length).toBe(1);
  expect(asked.filter((k) => k === "d4").length).toBe(4);
});
