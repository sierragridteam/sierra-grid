import { test, expect, type Page } from "@playwright/test";
import { answer } from "./api-origin";
const ready = async (page: import("@playwright/test").Page) => expect(page.locator("#content")).toHaveAttribute("aria-busy", "false", { timeout: 30000 });

/** A node that a monitor reads, from the table of nodes: its battery is known. */
async function openMonitored(page: Page) {
  await page.goto("/mesh/node/"); await ready(page);
  const row = page.locator("#mesh-node-rows tr").filter({ hasText: /\d V/ }).first();
  await expect(row).toBeVisible({ timeout: 45000 });
  await row.locator("a").click();
  await expect(page).toHaveURL(/\?node=[0-9a-f]{64}$/); await ready(page);
}

test("a row of the node table opens the node with its readings, and one archive is read a node", async ({ page }) => {
  const telemetry: string[] = [];
  page.on("request", request => { if (request.url().includes("/mesh/telemetry")) telemetry.push(new URL(request.url()).searchParams.get("node")!); });
  await openMonitored(page);
  const fleet = telemetry.slice(0, -1);
  expect(new Set(fleet).size).toBe(fleet.length);
  const card = page.locator(".record__aside .record-section", { hasText: "Readings" });
  await expect(card.locator(".ds-trend", { hasText: "Battery voltage" }).locator("sierra-sparkline")).toBeVisible({ timeout: 30000 });
  expect(await card.locator(".ds-trend").count()).toBeGreaterThan(1);
});

test("clicking a node on the map opens its card over the map", async ({ page }) => {
  await page.goto("/mesh/"); await ready(page);
  const host = page.locator("#mesh-network-map sierra-geo-map");
  await expect.poll(() => host.evaluate((el: any) => !!el.map?.getLayer("ds-points")), { timeout: 30000 }).toBe(true);
  // A regional node (labelled, focus) at its projected position. The position is read once the map has
  // come to rest and again for every click: the map fits its focus after its layers exist, and a live
  // refresh can redraw it, so a point projected half a second after load was sometimes not where the node was.
  const atRest = () => expect.poll(() => host.evaluate((el: any) => !el.map.isMoving()), { timeout: 30000 }).toBe(true);
  const nodePoint = () => host.evaluate((el: any) => {
    const i = el.data.features.findIndex((f: any) => f.properties.kind === "node" && f.properties.focus);
    const p = el.map.project(el.data.features[i].geometry.coordinates), r = el.map.getCanvas().getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y, label: el.data.features[i].properties.label };
  });
  const card = page.locator(".ds-map-card");
  // A click that lands while the map is redrawn opens nothing; it is made again at the node's new position.
  const clickNode = () => expect(async () => {
    await atRest(); const point = await nodePoint(); await page.mouse.click(point.x, point.y);
    await expect(card).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30000 });
  await clickNode();
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: "Open this node →" })).toBeVisible();
  // Its own links come up and the others fall back; closing the card puts them back.
  const faintest = () => host.evaluate((el: any) => Math.min(...el.data.features.filter((f: any) => f.properties.kind === "link").map((f: any) => f.properties.opacity)));
  expect(await faintest()).toBeLessThan(0.1);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  expect(await faintest()).toBeGreaterThan(0.1);
  // The close button works too.
  await clickNode();
  await card.getByRole("button", { name: "Close details" }).click();
  await expect(card).toHaveCount(0);
});


test("readings that cannot be read are said on the node's page", async ({ page }) => {
  await page.goto("/mesh/node/"); await ready(page);
  const href = await page.locator("#mesh-node-rows a").first().getAttribute("href");
  await page.route("https://data.sierragridteam.org/api/v1/mesh/telemetry*", route => route.abort());
  await page.route("https://data.sierragridteam.org/api/v1/mesh/delivery*", route => route.abort());
  await page.goto(href!); await ready(page);
  await expect(page.locator(".record__lead")).toContainText("Its hourly record could not be read.", { timeout: 30000 });
});


/**
 * The Roads page with its map held at a known moment. `routes` holds the road
 * layer, without which the page mounts no map: until it is let through, the
 * slot is the empty placeholder. `basemap` holds the map's style, without
 * which the map element is on the page and still says "Loading map.".
 * Moments are held and let go, not timed: the test measured after fixed waits
 * before, and what it measured depended on how fast the page loaded.
 *
 * The style is a plain ground, answered here: what is tested is the page's
 * layout and the map's gestures, and the real basemap's tiles are a third
 * party's (when its style takes over five seconds the map says "Geometry
 * only" in a note over the canvas, which is not what is tested here).
 */
async function roadsMap(page: Page) {
  const gate = () => { let open!: () => void; const held = new Promise<void>(resolve => { open = resolve; }); return { held, open }; };
  const routes = gate(), basemap = gate();
  const ground = { version: 8, sources: {}, layers: [{ id: "ground", type: "background", paint: { "background-color": "#e9e4d8" } }] };
  await page.route(url => url.pathname.endsWith("/map/road_segment.geojson"), async route => { await routes.held; await answer(body => body)(route); });
  await page.route("**/styles/positron*", async route => { await basemap.held; await route.fulfill({ json: ground, headers: { "access-control-allow-origin": "*" } }).catch(() => {}); });
  await page.goto("/roads/", { waitUntil: "domcontentloaded" });
  const slot = page.locator("#roads-map");
  await slot.waitFor({ state: "attached" });
  const height = async () => (await slot.boundingBox())!.height;
  /**
   * Loaded: the map is built and its "Loading map." line is gone, which the element does in the same step as
   * fitting the routes. (MapLibre's own `loaded()` is no use here: a map with moving dashes is always drawing.)
   */
  const loaded = async () => {
    routes.open(); basemap.open();
    await expect(slot.locator(".maplibregl-canvas")).toBeVisible({ timeout: 30000 });
    await expect(slot.locator("sierra-geo-map [role=status]").first()).toBeHidden({ timeout: 30000 });
  };
  return { slot, height, routes, basemap, loaded };
}

test("a page-sized map stands where its placeholder stood, and zooms with Ctrl + wheel while a plain wheel scrolls the page", async ({ page }) => {
  const { slot, height, loaded } = await roadsMap(page);
  // Before the routes arrive there is no map, only the room kept for it.
  await expect(slot.locator("sierra-geo-map")).toHaveCount(0);
  const reserved = await height();
  expect(reserved).toBeGreaterThan(400);
  await loaded();
  expect(Math.abs(await height() - reserved)).toBeLessThan(2);
  const canvas = slot.locator(".maplibregl-canvas");
  const overMap = async () => {
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
  // Read once the map has fitted its routes: before that the zoom is the map's starting one, and the fit changes it.
  const zoom = () => slot.locator("sierra-geo-map").evaluate((el: any) => el.map.getZoom());
  await overMap();
  const z0 = await zoom(), y0 = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y0);
  expect(await zoom()).toBe(z0);
  await overMap();
  await page.keyboard.down("Control"); await page.mouse.wheel(0, -400);
  await expect.poll(zoom).toBeGreaterThan(z0);
  await page.keyboard.up("Control");
});

test("a page-sized map does not move the page while it loads", async ({ page }) => {
  // The map's "Loading map." line is a note over the canvas (design system 0.9.11). Before that it took a line of
  // its own under the canvas until MapLibre had loaded, 49px, and everything below the map dropped and came back.
  const { slot, height, routes, loaded } = await roadsMap(page);
  await expect(slot.locator("sierra-geo-map")).toHaveCount(0);
  const reserved = await height();
  // The map element is on the page and its basemap has not answered: the longest a reader waits on a slow connection.
  routes.open();
  await expect(slot.locator("sierra-geo-map [role=status]").first()).toHaveText("Loading map.", { timeout: 30000 });
  const loading = await height();
  await loaded();
  expect(Math.abs(await height() - reserved)).toBeLessThan(2);
  expect(Math.abs(loading - reserved)).toBeLessThan(2);
});

test("a node's page draws the neighbors that share a position and lists every one", async ({ page }) => {
  const near = "ab".repeat(32), unplaced = "cd".repeat(32);
  // The node's own links, answered here so the count and the drawing are known.
  await page.route("https://data.sierragridteam.org/api/v1/mesh/links?node=*", route => {
    const node = new URL(route.request().url()).searchParams.get("node")!;
    const seen = new Date(Date.now() - 5 * 60_000).toISOString();
    return answer(() => ({
      window: "72h", generatedAt: new Date().toISOString(), node,
      links: [
        { a: node, b: near, observations: 120, daysActive: 3, firstSeen: seen, lastSeen: seen, bestSnr: 9.5 },
        { a: unplaced, b: node, observations: 4, daysActive: 1, firstSeen: seen, lastSeen: seen, bestSnr: -2 },
      ],
      nodes: {
        [near]: { name: "SIERRA Test Ridge", nodeType: "repeater", status: "ACTIVE", lastHeardAt: seen, lastRelayedAt: seen, location: { lat: 38.4, lng: -120.1 } },
        [unplaced]: { name: "Unplaced Radio", nodeType: "companion", status: "ACTIVE", lastHeardAt: seen, lastRelayedAt: null, location: null },
      },
    }))(route);
  });
  await openMonitored(page);
  const detail = page.locator("#neighbours");
  await expect(detail.locator(".feed-item")).toHaveCount(2, { timeout: 30000 });
  await expect(detail).toContainText("Unplaced Radio");
  // The pin, two unseen corners that set the first view, then a line and a point for the one neighbour that shares a position.
  const map = detail.locator("sierra-geo-map");
  await expect.poll(() => map.evaluate((el: any) => el.props.data.features.map((f: any) => f.properties.kind ?? "").join(","))).toBe(",view,view,link,neighbour");
  expect(await map.evaluate((el: any) => el.props.data.features[4].properties.label)).toBe("SIERRA Test Ridge");
});

test("a node's links that cannot be read are said, and the page still shows where the node is", async ({ page }) => {
  await page.route("https://data.sierragridteam.org/api/v1/mesh/links?node=*", route => route.abort());
  await openMonitored(page);
  await expect(page.locator("#neighbours")).toContainText("Its links could not be read.", { timeout: 30000 });
  await expect(page.locator("#neighbours sierra-geo-map")).toBeVisible();
});
