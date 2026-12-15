import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { answer, fromApi } from "./api-origin";

/**
 * Packets heard (/mesh/packets/): the list is the API's own today; what a
 * test is about (several radios, a failed read) is set by the test, since the
 * live record may have one radio reporting or several.
 */
const ready = async (page: Page) => expect(page.locator("#content")).toHaveAttribute("aria-busy", "false", { timeout: 30000 });
const LIST = (url: URL) => url.pathname === "/api/v1/mesh/packets";
const ONE = (url: URL) => /^\/api\/v1\/mesh\/packets\/[0-9a-f]{16}$/.test(url.pathname);
const eagle = { id: "meshcore:" + "0b".repeat(32), name: "TEST Eagle Gtwy", placeIds: [] }, alpine = { id: "meshcore:" + "13".repeat(32), name: "TEST Alpine Gtwy", placeIds: [] }, dorrington = { id: "meshcore:" + "0f".repeat(32), name: "TEST Dorrington Gtwy", placeIds: [] };

test("a packet opens from the list with its path, its own address, and no name for a shared prefix", async ({ page }) => {
  const given: { detail?: any } = {};
  await page.route(ONE, answer((body) => (given.detail = body)));
  await page.goto("/mesh/packets/"); await ready(page);
  await expect(page.locator("h1")).toHaveText("Packets heard");
  // Said once, plainly: text only for a public channel's message, no guessed sender, no direct messages.
  await expect(page.locator("#content")).toContainText("No other packet has content here, and a sender is never guessed.");
  await expect(page.locator("#content")).toContainText("are not listed at all");
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  const rows = page.locator("#packet-rows .packet-row");
  test.skip(!(await rows.count()), "No packet in the live record");
  // Wide: the list has the how-to beside it until a packet is chosen.
  await expect(page.locator("#packet-detail")).toContainText("Choose a packet to see how it reached the gateways");
  await expect(rows.first()).toHaveAccessibleName(/^\d\d:\d\d:\d\d PT, .+ ?, (up to \d+ hops|Direct|Not repeated) ?, heard by \d+ (of \d+ )?radios?/i);
  await rows.first().click();
  await expect(page.locator("#packet-detail .record-header__title")).not.toHaveText("Reading this packet…", { timeout: 30000 });
  const url = new URL(page.url());
  expect(url.searchParams.get("packet")).toMatch(/^[0-9a-f]{16}$/);
  expect(url.searchParams.get("at")).toBe(given.detail.packet.firstHeardAt);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#packet-detail .record-header__title")).toBeFocused();
  await expect(page.locator("#packet-detail .record-header__kicker, #packet-detail").first()).toContainText("How it reached SIERRA's gateways");
  // The row and the headline do not contradict: the row's "up to N" is never fewer than the first copy's hops.
  const most = given.detail.packet.maxHops, firstHops = given.detail.copies[0].hops;
  if (most !== null && firstHops !== null) expect(most).toBeGreaterThanOrEqual(firstHops);
  // The whole kept record is asked for, not the default day.
  // "1 of N" is explained only when a box reads that way.
  const sharedBox = given.detail.copies.some((c: any) => c.path.some((h: any) => h.candidates > 1));
  await expect(page.locator("#packet-detail .packet-key")).toHaveCount(sharedBox ? 1 : 0);
  // The path: sender not known, one box a repeater, the radio last.
  const copy = given.detail.copies[0], steps = page.locator(".packet-copy").first().locator(".packet-step");
  await expect(steps).toHaveCount(copy.path.length + 2);
  await expect(steps.first()).toContainText("Sender");
  await expect(steps.first()).toContainText("not known");
  await expect(steps.last()).toContainText(copy.radio.name);
  for (const [i, hop] of copy.path.entries()) {
    if (hop.candidates > 1) {
      await expect(steps.nth(i + 1).locator(".packet-step__label")).toHaveText(hop.prefix);
      await expect(steps.nth(i + 1).locator(".packet-step__note")).toHaveText(`1 of ${hop.candidates}`);
    }
  }
  // A radio in neither list is not called a miss.
  if (!given.detail.notHeard.length) await expect(page.locator("#packet-detail")).not.toContainText("Did not hear it");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The address opens the same packet by itself, and closing returns to the list's address.
  await page.goto(url.pathname + url.search); await ready(page);
  await expect(page.locator(".packet-copy").first().locator(".packet-step")).toHaveCount(copy.path.length + 2, { timeout: 30000 });
  await page.getByRole("link", { name: "Close this packet" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.has("packet")).toBe(false);
  await expect(page.locator("#packet-detail")).toContainText("Choose a packet");
  // Closing returns focus to the packet's row.
  await expect(page.locator(`#packet-rows .packet-row[data-packet="${url.searchParams.get("packet")}"]`).first()).toBeFocused();
});

test("the whole kept record is asked for, and a packet in the address does not keep the page busy", async ({ page }) => {
  const asked: URL[] = [];
  await page.route(LIST, async (route) => { asked.push(new URL(route.request().url())); await route.fallback(); });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(ONE, async (route) => { await held; await route.abort().catch(() => {}); });
  await page.goto("/mesh/packets/?packet=00000000000000aa"); await ready(page);
  // The list is ready while the packet is still being read.
  await expect(page.locator("#packet-detail .record-header__title")).toHaveText("Reading this packet…");
  const from = Date.parse(asked[0].searchParams.get("from") ?? "");
  expect((Date.now() - from) / 86_400_000, "from reaches past the days the record keeps").toBeGreaterThan(7);
  release();
  // Packets heard has no period: a hand-made history link shows no period control.
  await page.goto("/mesh/packets/?mode=history&time=fixed&from=2026-11-01T00:00:00.000Z&to=2026-11-02T00:00:00.000Z"); await ready(page);
  await expect(page.locator("#view-period")).toBeHidden();
  expect(new URL(page.url()).search).toBe("");
});

test("a filter that finds nothing says so far, stops after its bound, and goes on only when asked", async ({ page }) => {
  let calls = 0;
  // The record never ends and never holds one: every page comes back empty with more behind it.
  let first: { response: any; body: any } | undefined;
  await page.route(LIST, async (route) => {
    const n = ++calls;
    try {
      // The API's own first answer, emptied, stands for every page: its cursors are its own to read.
      if (!first) { const response = await fromApi(route); first = { response, body: await response.json() }; }
      await route.fulfill({ response: first.response, json: { ...first.body, packets: [], truncated: true, scanLimited: true, nextBefore: `cursor-${n}` } });
    } catch { await route.abort().catch(() => {}); }
  });
  await page.goto("/mesh/packets/?kind=RADIO_CHECK"); await ready(page);
  await expect(page.locator(".browser-empty h2")).toHaveText("No radio checks found so far");
  await expect(page.locator(".browser-results")).not.toContainText(/No radio checks on record|None was recorded|recorded none|That is every|every one/i);
  await expect(page.getByRole("button", { name: "Keep looking further back" })).toBeVisible();
  await page.waitForTimeout(2500);
  expect(calls, "one bounded step, and no reading by itself after it").toBe(5);
  await page.getByRole("button", { name: "Keep looking further back" }).click();
  await expect.poll(() => calls).toBe(10);
  await page.waitForTimeout(1500);
  expect(calls).toBe(10);
  await expect(page.locator(".browser-empty h2")).toHaveText("No radio checks found so far");
  // The filter's entries are words.
  const options = await page.locator("#packet-kind option").allTextContents();
  expect(options.join("|")).not.toContain("datas");
});

test("a long unbroken name wraps on a small phone, and what can be tapped is 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const long = "SIERRA_Averyverylongunbreakable_0123";
  await page.route((url) => url.pathname === "/api/v1/mesh/delivery", answer((body) => ({ ...body, receivers: body.receivers.map((r: any, i: number) => (i === 0 ? { ...r, name: long } : r)) })));
  await page.route(ONE, answer((body) => {
    const first = { ...body.copies[0], radio: { ...body.copies[0].radio, name: long } };
    first.path = [{ prefix: "a71c0d", candidates: 1, node: { id: "meshcore:a71c0d", name: long + "_Repeater_Number_0123456789", placeIds: [] } }, ...first.path];
    return { ...body, copies: [first], notHeard: [{ ...alpine, name: long + "_did_not_hear" }], unknown: [{ ...dorrington, name: long + "_unknown" }] };
  }));
  await page.goto("/mesh/packets/"); await ready(page);
  const rows = page.locator("#packet-rows .packet-row");
  test.skip(!(await rows.count()), "No packet in the live record");
  await rows.first().click();
  await expect(page.locator(".packet-copy").first()).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no sideways scroll").toBe(0);
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#packet-detail a, #packet-detail button, #packet-detail summary")]
    .filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }))
    .filter((r) => r.h < 44 || r.w < 44));
  expect(small, "tap targets in the open packet").toEqual([]);
});

test("several radios: heard, listening and missed, and unknown are kept apart", async ({ page }) => {
  await page.route((url) => url.pathname === "/api/v1/mesh/delivery", answer((body) => ({ ...body, receivers: [...body.receivers, ...[eagle, alpine].map((r) => ({ ...r, lastHeardHour: body.receivers[0]?.lastHeardHour ?? body.stream.rolledUpThrough, buckets: [] }))] })));
  await page.route(LIST, answer((body) => ({ ...body, packets: body.packets.map((p: any, i: number) => (i === 0 ? { ...p, receivers: 2 } : p)) })));
  await page.route(ONE, answer((body) => {
    const first = body.copies[0];
    const second = { ...first, radio: eagle, hops: 1, path: [{ prefix: "a71c", candidates: 1, node: { id: "meshcore:a71c", name: "TEST Named Repeater", placeIds: [] } }], late: true, heardAt: new Date(Date.parse(first.heardAt) + 95_000).toISOString(), timesHeard: 1 };
    return { ...body, packet: { ...body.packet, receivers: 2 }, copies: [first, second], notHeard: [alpine], unknown: [dorrington] };
  }));
  await page.goto("/mesh/packets/"); await ready(page);
  const rows = page.locator("#packet-rows .packet-row");
  test.skip(!(await rows.count()), "No packet in the live record");
  await expect(rows.first()).toContainText(/2 of \d+ radios/);
  await rows.first().click();
  const detail = page.locator("#packet-detail");
  await expect(detail.locator(".record-header__title")).toHaveText(/^2 radios heard it/, { timeout: 30000 });
  await expect(detail.locator(".packet-copy")).toHaveCount(2);
  // A repeater the API names is named; a late copy is marked and still a copy.
  await expect(detail.locator(".packet-copy").nth(1).locator(".packet-step.is-named")).toContainText("TEST Named Repeater");
  await expect(detail.locator(".packet-copy").nth(1)).toContainText("Late still counts as received");
  const others = detail.locator(".packet-radios li");
  await expect(others.filter({ hasText: "TEST Alpine Gtwy" })).toContainText("Did not hear it");
  await expect(others.filter({ hasText: "TEST Dorrington Gtwy" })).toContainText("Unknown");
  await expect(others.filter({ hasText: "TEST Dorrington Gtwy" })).not.toContainText("Did not hear it");
  await expect(detail).toContainText("That is unknown, not missed.");
});

test("a record that cannot be read or is behind concludes nothing", async ({ page }) => {
  await page.route(LIST, (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.goto("/mesh/packets/"); await ready(page);
  await expect(page.locator("#packet-count")).toHaveText("The packet record could not be read.");
  await expect(page.locator(".browser-results")).toContainText("Nothing here says what was or was not heard.");
  await expect(page.locator(".packets-stats")).toContainText("Not known: the packet record could not be read");
  await expect(page.locator("#content")).not.toContainText(/No packets (on record|listed)/);
  await page.unroute(LIST);
  // Records stopped arriving three hours ago: the page says so and since when.
  await page.route((url) => url.pathname === "/api/v1/mesh/delivery", answer((body) => ({ ...body, stream: { ...body.stream, lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() } })));
  await page.goto("/mesh/packets/"); await ready(page);
  await expect(page.locator(".packets-warning")).toContainText(/No gateway radio has sent a record since .+ PT\..+does not mean the mesh was quiet\./);
  // No count of radios is given as fact: not in the tile, not in a row.
  await expect(page.locator(".packets-stats .stat").first()).toContainText("Not known");
  await expect(page.locator(".packets-stats .stat").first()).not.toContainText(/^\D*\d+\s*$/m);
  await expect(page.locator("#packet-rows")).not.toContainText(/of \d+ radios/);
  await expect(page.locator(".packets-footnote")).not.toContainText("every few seconds");
});

test("a packet that is gone, a filter and a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/mesh/packets/?packet=0000000000000000&kind=ADVERT"); await ready(page);
  await expect(page.locator("#packet-detail .record-header__title")).toHaveText("This packet is not on record", { timeout: 30000 });
  await expect(page.locator("#packet-detail")).toContainText("kept about 7 days");
  // On a phone the open packet takes the list's place; closing brings the list back, still filtered.
  await expect(page.locator(".browser-results")).toBeHidden();
  await page.getByRole("link", { name: "Close this packet" }).click();
  await expect(page.locator(".browser-results")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("kind")).toBe("ADVERT");
  const kinds = await page.locator("#packet-rows .packet-row__kind").allTextContents();
  expect(kinds.every((k) => k.startsWith("Node announcement")), "only node announcements are listed").toBe(true);
  // A malformed id or kind is dropped from the address.
  await page.goto("/mesh/packets/?packet=nonsense&kind=EVERYTHING&at=yesterday"); await ready(page);
  expect(new URL(page.url()).search).toBe("");
  const rows = page.locator("#packet-rows .packet-row");
  if (await rows.count()) {
    const box = await rows.first().boundingBox();
    expect(box!.height, "a row is a full tap target").toBeGreaterThanOrEqual(44);
    await rows.first().click();
    await expect(page.locator("#packet-detail .record-header__title")).not.toHaveText("Reading this packet…", { timeout: 30000 });
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  // The list starts on the first screen of a phone.
  await page.goto("/mesh/packets/"); await ready(page);
  if (await rows.count()) expect((await rows.first().boundingBox())!.y, "the first row is on the first screen").toBeLessThan(844 - 44);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("the Mesh page leads to Packets heard, and it says what it is without JavaScript", async ({ page, request }) => {
  await page.goto("/mesh/"); await ready(page);
  await page.locator(".grid-hero").getByRole("link", { name: "Follow a packet to the gateways" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname).toBe("/mesh/packets/");
  await expect(page.locator("#trail a")).toHaveText("Mesh network");
  const body = await (await request.get("/mesh/packets/")).text();
  expect(body).toContain("What this page lists");
  expect(body).toContain("/api/v1/mesh/packets");
  expect(body).toMatch(/<meta name="robots" content="noindex"/);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/mesh/packets/");
});
