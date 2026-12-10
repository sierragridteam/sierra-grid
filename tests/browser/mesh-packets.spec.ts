import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { answer } from "./api-origin";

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
  // Said once, plainly: no text, no sender, no direct messages.
  await expect(page.locator(".packets-about")).toContainText("Not its text and not who sent it");
  await expect(page.locator(".packets-about")).toContainText("are not listed at all");
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  const rows = page.locator("#packet-rows .packet-row");
  test.skip(!(await rows.count()), "No packet in the live record");
  // Wide: the list has the how-to beside it until a packet is chosen.
  await expect(page.locator("#packet-detail")).toContainText("Choose a packet to see how far it went");
  await expect(rows.first()).toHaveAccessibleName(/^\d\d:\d\d:\d\d PT, .+ ?, (\d+ hops?|Direct|Not repeated) ?, heard by \d+ (of \d+ )?radios?/i);
  await rows.first().click();
  await expect(page.locator("#packet-detail .record-header__title")).not.toHaveText("Reading this packet…", { timeout: 30000 });
  const url = new URL(page.url());
  expect(url.searchParams.get("packet")).toMatch(/^[0-9a-f]{16}$/);
  expect(url.searchParams.get("at")).toBe(given.detail.packet.firstHeardAt);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#packet-detail .record-header__title")).toBeFocused();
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
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("the Mesh page leads to Packets heard, and it says what it is without JavaScript", async ({ page, request }) => {
  await page.goto("/mesh/"); await ready(page);
  await page.getByRole("link", { name: "Follow a packet through the mesh" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname).toBe("/mesh/packets/");
  await expect(page.locator("#trail a")).toHaveText("Mesh network");
  const body = await (await request.get("/mesh/packets/")).text();
  expect(body).toContain("What this page lists");
  expect(body).toContain("/api/v1/mesh/packets");
  expect(body).toMatch(/<meta name="robots" content="noindex"/);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/mesh/packets/");
});
