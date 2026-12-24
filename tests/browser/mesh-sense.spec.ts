/** The mesh pages as a reader moves through them: sense, notice, ask. Live data, so what is asserted is structure and where things lead. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const phone = { width: 390, height: 844 };
const week = (page: Page) => page.locator("#mesh-week");
const cells = "a.ds-heatmap__cell", pressed = "button.ds-heatmap__cell";
const settled = async (page: Page) => {
  await expect(page.locator(".mesh-kpis .stat").first()).toBeVisible({ timeout: 30000 });
  await expect(week(page).locator(pressed).first()).toBeVisible({ timeout: 30000 });
};
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const accessible = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 160)}`)).toEqual([]);

test("Mesh answers in its title; a gateway's hour is read in place and leads to the packets heard then, marked in their week", async ({ page }) => {
  await page.goto("/mesh/"); await settled(page);
  await expect(page.locator("h1")).toHaveText(/nodes (active )?in the last hour$/);
  const strip = week(page).locator(".ds-heatmap").first(), cell = strip.locator(`${pressed}:not(.is-off, .is-empty)`).last();
  await cell.hover();
  await expect(strip.locator(".ds-heatmap__point")).toHaveText(/ · \w{3}, \w{3} \d+ \d\d:00 PT: \d+\/min$/);
  await cell.click();
  await expect(page).toHaveURL(/\/mesh\/$/);
  const chosen = strip.locator(".ds-heatmap__chosen"), packets = chosen.getByRole("link", { name: "All packets heard this hour" });
  await expect(chosen.getByRole("link", { name: "Open node" })).toBeVisible();
  const href = new URL((await packets.getAttribute("href"))!, page.url());
  expect(Date.parse(href.searchParams.get("to")!) - Date.parse(href.searchParams.get("from")!)).toBe(3_600_000);
  await accessible(page);
  await packets.click();
  await expect(page).toHaveURL(/\/mesh\/packets\/\?from=/);
  await expect(page.locator("h1")).toHaveText(/^\w+day \d\d:00 to \d\d:00$/);
  await expect(page.locator(".packets-week .is-selected")).toHaveCount(1, { timeout: 30000 });
  await accessible(page);
});

test("a repeater's hour offers its node and never everyone's packets, and stays selected as the measurement changes", async ({ page }) => {
  await page.goto("/mesh/"); await settled(page);
  const strip = week(page).locator(".ds-heatmap").last(), cell = strip.locator(`${pressed}:not(.is-empty)`).last();
  await expect(strip).toContainText("Repeaters", { timeout: 30000 });
  await cell.click();
  const links = week(page).locator(".ds-heatmap__chosen a"), reading = week(page).locator(".ds-heatmap__chosen [role=status]").filter({ hasText: "·" });
  await expect(links).toHaveText(["Open node"]);
  const hour = (await reading.innerText()).replace(/: [^:]*$/, "");
  await week(page).getByRole("radio", { name: "Battery" }).check();
  await expect(reading).toContainText(`${hour}: `);
  await expect(reading).not.toContainText("/min");
  await expect(links).toHaveText(["Open node"]);
  await links.click();
  await expect(page).toHaveURL(/\/mesh\/node\/\?node=[0-9a-f]{64}$/);
  await expect(page.locator("#week h2")).toHaveText("Packets received, last 7 days", { timeout: 30000 });
  await expect(page.locator(".node-page")).toContainText("Node announcements");
  await page.locator(`#week ${pressed}:not(.is-empty)`).first().click();
  await expect(page.locator("#week .ds-heatmap__chosen")).toContainText("/min");
  await expect(page.locator("#week .ds-heatmap__chosen a")).toHaveCount(0);
});

test("the week is one tab stop a strip, and the arrow keys move in it", async ({ page }) => {
  await page.goto("/mesh/packets/");
  const strip = page.locator(".packets-week");
  await expect(strip.locator(cells).first()).toBeVisible({ timeout: 30000 });
  await expect(strip.locator(`${cells}[tabindex="0"]`)).toHaveCount(1);
  const start = strip.locator(`${cells}[data-row="2"][data-column="5"]`);
  await start.focus();
  await page.keyboard.press("ArrowRight");
  await expect(strip.locator(`${cells}[data-row="2"][data-column="6"]`)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(strip.locator(`${cells}[data-row="3"][data-column="6"]`)).toBeFocused();
});

test("a radio opens from its row; a gateway says what it hears, and Back returns", async ({ page }) => {
  await page.goto("/mesh/"); await settled(page);
  const gateway = week(page).locator(".ds-heatmap").first().locator(".ds-heatmap__label a").first();
  await gateway.click();
  await expect(page).toHaveURL(/\/mesh\/node\/\?node=[0-9a-f]{64}$/);
  await expect(page.locator(".node-state")).toContainText("Gateway", { timeout: 30000 });
  await expect(page.locator("#neighbours")).toContainText("What it hears");
  await expect(page.locator("#week h2")).toHaveText("Packets heard, last 7 days");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("#trail a")).toHaveText(["Mesh network", "Nodes"]);
  await accessible(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/mesh\/$/);
});

test("old addresses lead to the radio's page", async ({ page }) => {
  await page.goto("/mesh/"); await settled(page);
  const key = new URL((await week(page).locator(".ds-heatmap__label a").first().getAttribute("href"))!, page.url()).searchParams.get("node")!;
  for (const old of [`/mesh/?node=${key}`, `/mesh/reach/?gateway=${key}`, `/events/?layer=MESH&record=meshcore%3A${key}`]) {
    await page.goto(old);
    await expect(page, old).toHaveURL(`/mesh/node/?node=${key}`);
  }
  await page.goto("/mesh/reach/");
  await expect(page).toHaveURL(/\/mesh\/$/);
});

test("Packets lists every packet and marks what is encrypted", async ({ page }) => {
  let sent = 0;
  await page.route((url) => url.pathname === "/api/v1/mesh/packets", async (route) => {
    const response = await route.fetch(), body = await response.json();
    if (!sent) sent = body.packets.length;
    await route.fulfill({ response, json: { ...body, truncated: false, nextBefore: "" } });
  });
  await page.goto("/mesh/packets/");
  const rows = page.locator("#packet-rows .packet-item");
  await expect(rows.first()).toBeVisible({ timeout: 30000 });
  await expect(rows).toHaveCount(sent);
  await expect(rows.filter({ hasText: "Encrypted" }).first()).toContainText(/Channel (message|data)/);
  await expect(rows.filter({ hasText: "Node announcement" }).filter({ hasText: "Encrypted" })).toHaveCount(0);
  // On a wide screen the newest is open beside the list, without a step of history.
  await expect(page.locator(".packet-detail .record")).toBeVisible();
  await expect(page.locator(".packet-item .is-selected")).toHaveCount(1);
});

test("the tiles for nodes here and beyond open their tables, and a row its node", async ({ page }) => {
  await page.goto("/mesh/"); await settled(page);
  const tile = (label: string) => page.locator(".mesh-kpis .stat", { hasText: label });
  const here = Number(await tile("Nodes here").locator(".stat__value").innerText());
  await tile("Nodes here").getByRole("link").click();
  await expect(page).toHaveURL(/\/mesh\/node\/$/);
  await expect(page.locator("#mesh-node-rows tr")).toHaveCount(here, { timeout: 30000 });
  await expect(page.locator("#trail a")).toHaveText(["Mesh network"]);
  await accessible(page);
  await page.goBack(); await settled(page);
  await tile("Reaches").getByRole("link").click();
  await expect(page).toHaveURL(/\/mesh\/node\/#beyond$/);
  await expect(page.locator("#beyond")).toBeInViewport({ timeout: 30000 });
  await page.locator("#beyond tbody a").first().click();
  await expect(page).toHaveURL(/\/mesh\/node\/\?node=[0-9a-f]{64}$/);
  await expect(page.locator("#trail a")).toHaveText(["Mesh network", "Nodes"]);
});

test("a page under Mesh starts where every other page does: a kicker, then the title", async ({ page }) => {
  const top = async (path: string, kicker: string) => {
    await page.goto(path);
    // The built header gives way to the live one: measure once the view is up.
    await expect(page.locator("#content")).toHaveAttribute("aria-busy", "false", { timeout: 30000 }); await expect(page.locator("h1")).toBeVisible();
    const of = (selector: string) => page.locator(selector).first().evaluate((el) => { const r = el.getBoundingClientRect(), c = getComputedStyle(el); return { x: Math.round(r.x), size: c.fontSize, color: c.color, family: c.fontFamily }; });
    return { kicker: await of(kicker), title: await of("h1"), y: Math.round((await page.locator("h1").boundingBox())!.y) };
  };
  const home = await top("/mesh/", ".page-header .kicker"), packets = await top("/mesh/packets/", "#trail a"), nodes = await top("/mesh/node/", "#trail a");
  for (const under of [packets, nodes]) {
    expect(under.kicker).toEqual(home.kicker); expect(under.title).toEqual(home.title);
    expect(Math.abs(under.y - home.y)).toBeLessThanOrEqual(2);
  }
});

test("hours nobody listened are said to be that, never an empty mesh", async ({ page }) => {
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 48 * 3_600_000, iso = (t: number) => new Date(t).toISOString();
  await page.route(/\/api\/v1\/mesh\/delivery/, async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, activity: (body.activity ?? []).filter((a: any) => Date.parse(a.start) !== at) } });
  });
  await page.route(/\/api\/v1\/mesh\/packets\?/, async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, packets: [], truncated: false, nextBefore: "" } });
  });
  await page.goto(`/mesh/packets/?from=${iso(at)}&to=${iso(at + 3_600_000)}`);
  await expect(page.locator(".browser-empty")).toContainText("Not listening", { timeout: 30000 });
  await expect(page.locator(".packets-week .is-selected")).toHaveClass(/is-off/);
});

test("on a phone nothing runs past the screen and a cell is wide enough to press", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/mesh/"); await settled(page); await fits(page);
  const key = new URL((await week(page).locator(".ds-heatmap__label a").first().getAttribute("href"))!, page.url()).searchParams.get("node")!;
  await accessible(page);
  await page.goto(`/mesh/node/?node=${key}`);
  await expect(page.locator("#week .ds-heatmap")).toBeVisible({ timeout: 30000 }); await fits(page);
  expect((await page.locator(`#week ${pressed}`).first().boundingBox())!.width).toBeGreaterThan(24);
  await page.goto("/mesh/packets/");
  await expect(page.locator("#packet-rows .packet-item").first()).toBeVisible({ timeout: 30000 }); await fits(page);
});

test("a period the record no longer holds is said to be that, never empty", async ({ page }) => {
  await page.goto("/mesh/packets/?from=2026-11-01T10:00:00.000Z&to=2026-11-01T11:00:00.000Z");
  await expect(page.locator(".packets-browser .browser-empty h2")).toHaveText("No longer on record", { timeout: 30000 });
  await expect(page.locator("#content")).not.toContainText("None were recorded");
});

test("Mesh: readings that could not be read are not called missing, and no recorded hour is drawn as not listening", async ({ page }) => {
  await page.route((url) => /\/mesh\/(telemetry|delivery)/.test(url.pathname), (route) => route.fulfill({ status: 500, json: { code: 13, message: "no" } }));
  await page.goto("/mesh/");
  await expect(page.locator("#mesh-week")).toContainText("The week could not be read.", { timeout: 60000 });
  await expect(page.locator("#mesh-week")).not.toContainText("No readings");
  await expect(page.locator(".mesh-kpis")).not.toContainText("no gateway record");
});

test("a radio that could not be read is not said to be off the record", async ({ page }) => {
  await page.route((url) => /\/api\/v1\/(events\/|mesh\/delivery)/.test(url.pathname), (route) => route.fulfill({ status: 500, json: { code: 13, message: "no" } }));
  await page.goto(`/mesh/node/?node=${"ab".repeat(32)}`);
  await expect(page.locator("#content")).toContainText("This radio could not be read", { timeout: 60000 });
  await expect(page.locator("#content")).not.toContainText("not on record");
});

test("the node table keeps the nodes beyond when a refresh of the links fails", async ({ page }) => {
  await page.clock.install();
  let fail = false, failed = 0;
  await page.route((url) => url.pathname.endsWith("/mesh_link.geojson"), (route) => { if (!fail) return route.continue(); failed++; return route.fulfill({ status: 500, json: { code: 13, message: "no" } }); });
  await page.goto("/mesh/node/");
  const beyond = page.locator("#beyond tbody tr");
  await expect(beyond.first()).toBeVisible({ timeout: 30000 });
  const before = await beyond.count();
  fail = true;
  await page.clock.fastForward(61_000);
  await expect.poll(() => failed, { timeout: 15000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(beyond).toHaveCount(before);
  await expect(page.locator(".page-header")).not.toContainText("0 beyond");
});

test("a gateway page left open for hours draws no recorded hour as not listening", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.now() - 6 * 3_600_000) });
  const windows: string[] = [];
  await page.route((url) => url.pathname.endsWith("/mesh/delivery"), (route) => { windows.push(new URL(route.request().url()).searchParams.get("to") ?? ""); return route.continue(); });
  const d = await (await fetch("https://data.sierragridteam.org/api/v1/mesh/delivery?bucket=WINDOW")).json();
  const gateway = [...d.receivers].sort((a: any, b: any) => Date.parse(b.lastHeardHour) - Date.parse(a.lastHeardHour))[0].id.replace("meshcore:", "");
  await page.goto(`/mesh/node/?node=${gateway}`);
  await expect(page.locator("#week .ds-heatmap")).toBeVisible({ timeout: 30000 });
  await page.clock.setSystemTime(new Date());
  await page.clock.fastForward(601_000);
  await expect.poll(() => new Set(windows).size, { timeout: 20000 }).toBeGreaterThan(1);
  const to = Math.floor(Date.now() / 3_600_000) * 3_600_000, iso = (t: number) => new Date(t).toISOString();
  const week = await (await fetch(`https://data.sierragridteam.org/api/v1/mesh/delivery?bucket=HOUR&from=${iso(to - 12 * 3_600_000)}&to=${iso(to)}`)).json();
  const heard = week.receivers.find((r: any) => r.id.endsWith(gateway)).buckets.filter((b: any) => b.hoursCounted > 0 && Date.parse(b.start) < Date.parse(week.stream.rolledUpThrough)).map((b: any) => iso(Date.parse(b.start)));
  expect(heard.length).toBeGreaterThan(0);
  const part = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", ...o }).format(t);
  // A cell is named by its day and the hour it starts: "Tue, Dec 22 · 14:00 to 15:00 PT: 32/min".
  const name = (start: string) => `${part(Date.parse(start), { weekday: "short", month: "short", day: "numeric" })} · ${part(Date.parse(start), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} to `;
  for (const start of heard) await expect(page.locator(`#week ${pressed}[aria-label^="${name(start)}"]`)).not.toHaveClass(/is-off/, { timeout: 15000 });
});
