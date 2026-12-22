import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { alder, birch, broken, busy, cedar, deliveryAnswer, dogwood, elm, harbor, heardFromAnswer, json, keyOf, mockMesh, nodeEvent, reachOfAnswer, ready, ridge, summit, type Mocks } from "./mesh-mock";

/**
 * One node's page (/mesh/node/?node=): what a gateway hears, and which
 * gateways hear a node. Against invented data (mesh-mock.ts): what is drawn
 * and what is only listed, a gateway with no record, and a service that is
 * busy or fails. Nothing unread is ever shown as nothing heard.
 */
const of = (node: { id: string }) => `/mesh/node/?node=${keyOf(node)}`;
const LAYER = (url: URL) => /\/map\/mesh_node\.geojson$/.test(url.pathname);
/** Where the invented nodes are, as the map layer says it. */
const layer = () => ({ type: "FeatureCollection", metadata: { layer: "mesh_node", area: "ebbetts-pass", generatedAt: new Date().toISOString(), sourceStatus: "OK", attribution: "", schemaVersion: 1 },
  features: [ridge, harbor, alder, birch, cedar, dogwood, elm].flatMap((n) => {
    const c = nodeEvent(n).geometry?.centroid;
    return c ? [{ type: "Feature", geometry: { type: "Point", coordinates: [c.lng, c.lat] }, properties: { id: n.id, layer: "MESH_NODE", kind: "Mesh node", category: "repeater", severity: "INFO", severityRank: 0, headline: n.name, status: "ACTIVE", updatedAt: new Date().toISOString(), source: { id: "meshcore", name: "MeshCore", url: "", attribution: "" }, mesh: { publicKey: keyOf(n), nodeType: "repeater", name: n.name, snr: 0, rssi: 0, hopCount: 0, gateways: [] } } }] : [];
  }) });
async function open(page: Page, node: { id: string }, mocks: Mocks = {}, places = (route: import("@playwright/test").Route) => json(route, layer()) as unknown) {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, mocks);
  await page.route(LAYER, places);
  await page.goto(of(node)); await ready(page);
}
const hears = (page: Page) => page.locator("#neighbours");
const heardBy = (page: Page) => page.locator(".record-section").filter({ has: page.getByRole("heading", { name: "Heard by gateways" }) });
const lines = (page: Page) => hears(page).locator("sierra-geo-map").evaluate((el: any) => el.props.data.features.filter((f: any) => f.properties.kind === "hears").map((f: any) => f.properties.label).sort());
const sideways = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test("the tab's title is the radio's name once, whatever is in the name", async ({ page }) => {
  await page.route((url) => url.pathname.includes("/api/v1/events/meshcore"), async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, mesh: { ...body.mesh, name: "A | B · $& C" } } });
  });
  const nodes = await (await fetch("https://data.sierragridteam.org/api/v1/places/ebbetts-pass/map/mesh_node.geojson")).json();
  const node = nodes.features.find((f: any) => f.properties.mesh.nodeType === "repeater").properties.mesh.publicKey;
  await page.goto(`/mesh/node/?node=${node}`);
  await expect(page).toHaveTitle("A | B · $& C · S.I.E.R.R.A Grid", { timeout: 30000 });
  await expect(page.locator(".record__lead")).toBeVisible({ timeout: 30000 });
  await expect(page).toHaveTitle("A | B · $& C · S.I.E.R.R.A Grid");
});

test("a gateway's page: the map of its named, placed repeaters, their list, and the prefixes in a line", async ({ page }) => {
  await open(page, ridge);
  await expect(page.locator("h1")).toHaveText("TEST Ridge Gtwy");
  await expect(page.locator("#trail a")).toHaveText(["Mesh network", "Nodes"]);
  await expect(page.locator(".node-state")).toContainText(/Listening\s*Gateway/);
  await expect(hears(page).locator(".record-section__note")).toHaveText(/^\w{3} \d+, \d\d:00 to \w{3} \d+, \d\d:00 PT$/);
  // Listed: every named repeater with its signal, each leading to its own page.
  const rows = hears(page).locator(".feed-item");
  await expect(rows.locator(".feed-item__title")).toHaveText(["TEST Alder Rptr", "TEST Birch Rptr", "TEST Dogwood Rptr", "TEST Cedar Rptr"]);
  await expect(rows.first()).toContainText("SNR 11.8 dB · RSSI −41 dBm");
  await expect(rows.getByRole("link", { name: "TEST Dogwood Rptr" })).toHaveAttribute("href", of(dogwood));
  await expect(hears(page)).toContainText(/Not told apart: e1 180 \(1 of 4\), 7f 22 \(1 known\), 9d 9 \(unknown\)/);
  // Drawn: a line to each of them that shares a position, nothing of the other gateway.
  await expect.poll(() => lines(page)).toEqual(["TEST Ridge Gtwy hears TEST Alder Rptr", "TEST Ridge Gtwy hears TEST Birch Rptr", "TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
  await expect(hears(page)).not.toContainText("TEST Elm Rptr");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a row that names a node for a one-byte or shared prefix is listed as a prefix, not drawn", async ({ page }) => {
  const answer = heardFromAnswer();
  const row = (prefix: string, node: typeof alder, candidates: number, packets: number) => ({ ...answer.radios[0].heardFrom[0], prefix, node, candidates, packets });
  answer.radios[0].heardFrom = [row("a1", alder, 1, 500), row("b2b2", birch, 3, 200), row("d4d4", dogwood, 1, 40)] as typeof answer.radios[0]["heardFrom"];
  await open(page, ridge, { heardFrom: (route) => json(route, answer) });
  await expect(hears(page).locator(".feed-item__title")).toHaveText(["TEST Dogwood Rptr"]);
  await expect(hears(page)).toContainText(/a1 500 \(1 known\), b2b2 200 \(1 of 3\)/);
  await expect.poll(() => lines(page)).toEqual(["TEST Ridge Gtwy hears TEST Dogwood Rptr"]);
});

test("a gateway with nothing to show is unknown or not listening, not a zero", async ({ page }) => {
  // Listed in the record and not reporting.
  await open(page, summit, { delivery: (route) => json(route, deliveryAnswer({ reporting: [ridge, harbor], quiet: [summit] })) });
  await expect(page.locator(".node-state .badge")).toHaveText("Not listening");
  await expect(hears(page)).toContainText("Not listening in these hours, so not known.");
  await expect(page.locator(".record__facts")).not.toContainText(/\b0\b(?! h)/);
  // Reporting, with nothing in the answer: that is what was recorded.
  await open(page, harbor, { heardFrom: (route) => json(route, { ...heardFromAnswer(), radios: heardFromAnswer().radios.slice(0, 1) }) });
  await expect(hears(page)).toContainText("Nothing recorded in these hours.");
  // The record stopped three hours ago: whether it listens is not known.
  await open(page, ridge, { heardFrom: (route) => json(route, { ...heardFromAnswer(), radios: [] }), delivery: (route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() })) });
  await expect(page.locator(".node-state .badge")).toHaveText("Not known");
  await expect(hears(page)).not.toContainText("Nothing recorded");
});

test("a key nobody has is not on record, and the page leads to the nodes", async ({ page }) => {
  await open(page, { id: `meshcore:${"f".repeat(64)}` });
  await expect(page.locator("#content")).toContainText("This radio is not on record");
  await expect(page.locator("#content").getByRole("link", { name: "All nodes" })).toHaveAttribute("href", "/mesh/node/");
});

test("a busy service is waited for and asked again, then said to be busy; nothing is shown as nothing heard", async ({ page }) => {
  let calls = 0;
  await open(page, ridge, { heardFrom: (route) => (++calls <= 2 ? busy(route, "1") : json(route, heardFromAnswer())) });
  await expect(hears(page)).toContainText(/Service busy\. Asking again in 1 second \(try [23] of 4\)\./);
  await expect(hears(page).locator(".feed-item")).toHaveCount(4, { timeout: 15000 });
  expect(calls).toBe(3);
  // It refuses every time, asking for no wait: the page waits a second all the same.
  const asked: number[] = [];
  await open(page, ridge, { heardFrom: (route) => { asked.push(Date.now()); return busy(route, "0"); } });
  await expect(hears(page)).toContainText("Service busy after 4 tries: what this gateway hears was not read.", { timeout: 15000 });
  expect(asked.length).toBe(4);
  for (let i = 1; i < asked.length; i++) expect(asked[i] - asked[i - 1], "a second between tries").toBeGreaterThanOrEqual(900);
  await expect(hears(page)).not.toContainText(/Nothing recorded|not known/i);
  await page.waitForTimeout(1500);
  expect(asked.length, "it does not go on asking by itself").toBe(4);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page);
  await hears(page).getByRole("button", { name: "Try again" }).click();
  await expect(hears(page).locator(".feed-item")).toHaveCount(4);
});

test("a source that failed says so: the answer, or where the nodes are", async ({ page }) => {
  await open(page, ridge, { heardFrom: (route) => broken(route) });
  await expect(hears(page)).toContainText("What this gateway hears could not be read.");
  await expect(hears(page).locator(".feed-item")).toHaveCount(0);
  // Where the nodes are could not be read: the list is whole and no line is drawn.
  await open(page, ridge, {}, (route) => broken(route));
  await expect(hears(page).locator(".feed-item")).toHaveCount(4);
  await expect.poll(() => lines(page)).toEqual([]);
});

test("a phone: names typed by strangers are bounded, nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = String.fromCodePoint(0x0301), zwj = String.fromCodePoint(0x200d), flip = String.fromCodePoint(0x202e);
  const typed: Record<string, string> = { [alder.id]: "W".repeat(64), [birch.id]: "i", [dogwood.id]: `${flip}rtpR tseT`, [ridge.id]: "M" + (mark.repeat(4) + zwj).repeat(120) };
  const swap = <T extends { id: string; name: string }>(n: T): T => ({ ...n, name: typed[n.id] ?? n.name });
  const heard = heardFromAnswer(), delivery = deliveryAnswer();
  heard.radios = heard.radios.map((r) => ({ ...r, radio: swap(r.radio), heardFrom: r.heardFrom.map((h) => (h.node ? { ...h, node: swap(h.node) } : h)) }));
  delivery.receivers = delivery.receivers.map(swap);
  await open(page, ridge, { heardFrom: (route) => json(route, heard), delivery: (route) => json(route, delivery) });
  await expect(hears(page).locator(".feed-item")).toHaveCount(4);
  await sideways(page);
  expect(await page.locator("#content").evaluate((e, c) => (e.textContent ?? "").includes(c), flip)).toBe(false);
  await expect(hears(page).getByRole("link", { name: "rtpR tseT" })).toBeVisible();
  for (const box of await page.locator("#trail a").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(40);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a node's page says which gateways hear its announcements, and each leads to that gateway", async ({ page }) => {
  await open(page, dogwood);
  await expect(heardBy(page).locator(".feed-item")).toHaveText([/TEST Ridge Gtwy\s*1 to 4 hops, typically 2/, /TEST Harbor Gtwy\s*7 to 12 hops, typically 9/]);
  await expect(page.locator("[data-page-updated]")).toContainText("a radio missing here is not out of reach");
  await heardBy(page).getByRole("link", { name: "TEST Ridge Gtwy" }).click();
  await expect(page).toHaveURL(of(ridge));
  await expect(page.locator("h1")).toHaveText("TEST Ridge Gtwy");
});

test("which gateways hear a node: none, a capped count, busy and failed are told apart", async ({ page }) => {
  await open(page, cedar, { reachOf: (route) => json(route, reachOfAnswer(cedar, { radios: [] })) });
  await expect(heardBy(page)).toContainText("No gateway recorded it");
  await expect(heardBy(page)).toContainText("Not proof it is out of reach");
  // A capped count with nobody listed is not a finding.
  await open(page, cedar, { reachOf: (route) => json(route, reachOfAnswer(cedar, { radios: [], advertsCapped: true, adverts: 2000 })) });
  await expect(heardBy(page)).toContainText("No gateway listed");
  await expect(heardBy(page)).toContainText("Newest 2,000 announcements only");
  await open(page, cedar, { reachOf: (route) => broken(route) });
  await expect(heardBy(page)).toContainText("Which gateways hear it could not be read.");
  const asked: number[] = [];
  await open(page, cedar, { reachOf: (route) => { asked.push(Date.now()); return busy(route, "0"); } });
  await expect(heardBy(page)).toContainText("Service busy after 4 tries: which gateways hear it was not read.", { timeout: 20000 });
  expect(asked.length).toBe(4);
  await expect(heardBy(page)).not.toContainText(/No gateway recorded|out of reach/);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page);
  await heardBy(page).getByRole("button", { name: "Try again" }).click();
  await expect(heardBy(page).locator(".feed-item")).toHaveCount(1);
});

test("a page the reader has left stops asking the busy service", async ({ page }) => {
  const asked: string[] = [];
  await open(page, alder, { reachOf: (route, url) => { asked.push((url.searchParams.get("node") ?? "").replace("meshcore:", "").slice(0, 2)); return busy(route, "2"); } });
  await expect.poll(() => asked.length).toBe(1);
  // Left inside the app, so the document and its timers live on.
  await page.locator("#trail a").first().click();
  await expect(page).toHaveURL(/\/mesh\/$/);
  await page.waitForTimeout(3500);
  expect(asked).toEqual(["a1"]);
});
