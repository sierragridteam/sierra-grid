import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { answer, fromApi } from "./api-origin";
import { json, mockMesh, packetDetails, packetsAnswer, ridge as mockRidge } from "./mesh-mock";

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
  // The title is said once: no line above it repeats the section.
  await expect(page.locator(".grid-hero .kicker")).toHaveCount(0);
  await expect(page.locator("#trail")).toHaveText("Mesh network / Packets heard");
  // What is longer than a label is one folded block: text only for a public channel's message, no direct messages.
  await expect(page.locator(".packet-about > summary")).toHaveText("About this data");
  await expect(page.locator(".packet-about p").first()).toBeHidden();
  await page.locator(".packet-about > summary").click();
  await expect(page.locator(".packet-about")).toContainText("messages addressed to one node are never listed");
  await page.locator(".packet-about > summary").click();
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  const rows = page.locator("#packet-rows .packet-row");
  test.skip(!(await rows.count()), "No packet in the live record");
  // Wide: the list has the how-to beside it until a packet is chosen.
  await expect(page.locator("#packet-detail")).toHaveText("Choose a packet to see its path to the gateways.");
  await expect(rows.first()).toHaveAccessibleName(/^\d\d:\d\d:\d\d PT, .+ ?, (up to \d+ hops|Direct|Not repeated) ?, heard by \d+ (of \d+ )?radios?/i);
  await rows.first().click();
  await expect(page.locator("#packet-detail .record-header__title")).not.toHaveText("Reading this packet…", { timeout: 30000 });
  const url = new URL(page.url());
  expect(url.searchParams.get("packet")).toMatch(/^[0-9a-f]{16}$/);
  expect(url.searchParams.get("at")).toBe(given.detail.packet.firstHeardAt);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#packet-detail .record-header__title")).toBeFocused();
  // The trail names the open packet, after the list it came from.
  await expect(page.locator("#trail a")).toHaveText(["Mesh network", "Packets heard"]);
  await expect(page.locator("#trail [aria-current='page']")).toHaveText(/\S/);
  await expect(page.locator(".packet-about")).toHaveCount(1);
  // The row and the headline do not contradict: the row's "up to N" is never fewer than the first copy's hops.
  const most = given.detail.packet.maxHops, firstHops = given.detail.copies[0].hops;
  if (most !== null && firstHops !== null) expect(most).toBeGreaterThanOrEqual(firstHops);
  // The whole kept record is asked for, not the default day.
  // The path, once: the sender, each repeater in order, the gateway last. A shared prefix is not a name.
  const copy = given.detail.copies[0], steps = page.locator(".packet-path .ds-timeline__item");
  await expect(page.locator(".packet-path")).toHaveCount(1);
  await expect(steps).toHaveCount(copy.path.length + 2);
  await expect(steps.first().locator(".ds-timeline__time")).toHaveText("Sent");
  await expect(steps.last()).toContainText(copy.radio.name);
  for (const [i, hop] of copy.path.entries()) {
    if (hop.candidates > 1) await expect(steps.nth(i + 1).locator(".ds-timeline__label")).toHaveText(new RegExp(`^\\s*${hop.prefix}\\s*1 of ${hop.candidates}\\s*$`));
  }
  // A radio the API does not list as having missed it is not called a miss.
  if (!given.detail.notHeard.length) await expect(page.locator("#packet-detail .packet-gateways")).not.toContainText("No copy");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The address opens the same packet by itself, and closing returns to the list's address.
  await page.goto(url.pathname + url.search); await ready(page);
  await expect(page.locator(".packet-path .ds-timeline__item")).toHaveCount(copy.path.length + 2, { timeout: 30000 });
  await page.getByRole("link", { name: "Close this packet" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.has("packet")).toBe(false);
  await expect(page.locator("#packet-detail")).toContainText("Choose a packet");
  await expect(page.locator("#trail")).toHaveText("Mesh network / Packets heard");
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
  await expect(page.locator(".packet-gateways tbody tr")).toHaveCount(3, { timeout: 30000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no sideways scroll").toBe(0);
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#packet-detail a, #packet-detail button, #packet-detail summary")]
    .filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }))
    .filter((r) => r.h < 44 || r.w < 44));
  expect(small, "tap targets in the open packet").toEqual([]);
});

test("several radios: heard, listening and missed, and unknown are kept apart", async ({ page }) => {
  // The record is current and covers the listed packets, whatever the live one is today:
  // a count "of N radios" is only given then (a record that is behind says how many heard, not out of how many).
  const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString();
  await page.route((url) => url.pathname === "/api/v1/mesh/delivery", answer((body) => ({ ...body, from: "2026-01-01T00:00:00Z",
    stream: { ...body.stream, lastReceivedAt: new Date().toISOString(), rolledUpThrough: hour },
    receivers: [...body.receivers, eagle, alpine].map((r) => ({ buckets: [], ...r, lastHeardHour: hour })) })));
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
  // One row per gateway; the count is of those that were listening.
  const gateways = detail.locator(".packet-gateways tbody tr");
  await expect(gateways).toHaveCount(4, { timeout: 30000 });
  const reached = detail.locator(".packet-facts .stat").filter({ hasText: "Reached" });
  await expect(reached.locator(".stat__value")).toHaveText("2 of 3 gateways");
  await expect(reached.locator(".badge")).toHaveText(["1 not listening"]);
  // A late copy is marked and still a copy; a repeater the API names is named.
  const late = gateways.filter({ hasText: "TEST Eagle Gtwy" });
  await expect(late.locator(".packet-status")).toHaveText("Heard late");
  await expect(late.locator("td[data-label='Last hop']")).toHaveText("TEST Named Repeater");
  await expect(gateways.filter({ hasText: "TEST Alpine Gtwy" }).locator(".packet-status")).toHaveText("No copy");
  await expect(gateways.filter({ hasText: "TEST Dorrington Gtwy" }).locator(".packet-status")).toHaveText("Not listening");
  // A gateway with no copy has no hops, time or signal, and none is a zero.
  await expect(gateways.filter({ hasText: "TEST Dorrington Gtwy" }).locator("td[data-label='Hops']")).toHaveText("—");
  // The path is shown once; the switch above it offers only the gateways that have a copy.
  await expect(detail.locator(".packet-path")).toHaveCount(1);
  await expect(detail.locator(".packet-switch .segmented__option")).toHaveCount(2);
  await detail.locator(".packet-switch .segmented__option").filter({ hasText: "TEST Eagle Gtwy" }).click();
  await expect(detail.getByRole("radio", { name: "TEST Eagle Gtwy" })).toBeChecked();
  await expect(detail.locator(".packet-path .ds-timeline__item")).toHaveText([/^\s*Sent/, /^\s*1\s*TEST Named Repeater/, /^\s*Heard\s*TEST Eagle Gtwy/]);
});

test("an open packet is a header, four facts, one path and one table; the rest is folded", async ({ page }) => {
  await mockMesh(page);
  // An announcement: its node is the sender, and the title says so.
  await page.goto("/mesh/packets/?packet=00000000000000a2"); await ready(page);
  const detail = page.locator("#packet-detail");
  await expect(detail.locator(".record-header__title")).toHaveText("Announcement from TEST Dogwood Rptr", { timeout: 30000 });
  await expect(page.locator("#trail")).toHaveText("Mesh network / Packets heard / Announcement from TEST Dogwood Rptr");
  await expect(detail.locator(".packet-facts .stat__label")).toHaveText(["First heard", "Reached"]);
  await expect(detail.locator(".packet-facts .stat").last().locator(".stat__value")).toHaveText("2 of 3 gateways");
  await expect(detail.locator(".report-block h3")).toHaveText(["Path", "Gateways"]);
  await expect(detail.getByRole("radio", { name: "TEST Ridge Gtwy" })).toBeChecked();
  // Named hop: the name only. Shared prefix: the prefix and "1 of 2", never a name.
  const steps = detail.locator(".packet-path .ds-timeline__item");
  await expect(steps).toHaveText([/^\s*Sent\s*TEST Dogwood Rptr\s*$/, /^\s*1\s*TEST Cedar Rptr\s*$/, /^\s*2\s*e1\s*1 of 2\s*$/, /^\s*Heard\s*TEST Ridge Gtwy\s*$/]);
  await expect(detail.locator(".packet-path .ds-timeline")).toHaveAttribute("aria-label", "Path: TEST Dogwood Rptr, then TEST Cedar Rptr, then e1 (1 of 2), then TEST Ridge Gtwy");
  const rows = detail.locator(".packet-gateways tbody tr");
  await expect(rows.locator("th")).toHaveText(["TEST Ridge Gtwy", "TEST Harbor Gtwy", "TEST Summit Gtwy"]);
  await expect(rows.locator(".packet-status")).toHaveText(["Heard", /^\s*Heard late\s*3 copies\s*$/, "No copy"]);
  await expect(rows.nth(1).locator("td[data-label='Hops']")).toHaveText("5");
  await expect(rows.nth(1).locator("td[data-label='SNR · RSSI']")).toHaveText("−1.5 dB · −112 dBm");
  // The table fits its card: no column is cut off at the edge.
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await detail.locator(".packet-gateways").evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)).toBe(0);
  // The other gateway's path replaces the first; one prefix a single known node has is still not named.
  await detail.locator(".packet-switch .segmented__option").filter({ hasText: "TEST Harbor Gtwy" }).click();
  await expect(detail.getByRole("radio", { name: "TEST Harbor Gtwy" })).toBeChecked();
  await expect(steps).toHaveCount(7);
  await expect(steps.nth(2)).toHaveText(/^\s*2\s*7f\s*1 known\s*$/);
  // Folded: the packet's own facts and the page's explanations. Each fact is on the page once.
  await expect(detail.locator("details[open]")).toHaveCount(0);
  await expect(detail.locator("details > summary")).toHaveText(["Packet details", "About this data"]);
  await expect(detail.locator(".packet-details dl")).toBeHidden();
  await detail.locator(".packet-details > summary").click();
  await expect(detail.locator(".packet-details dl")).toContainText("00000000000000a2");
  await expect(detail.locator(".packet-details caption")).toHaveText("Every hop recorded");
  expect((await detail.innerText()).match(/Announcement from/g)?.length).toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // A message: its text is the title, the channel and the name are facts, and a gateway that was not listening is a chip.
  await page.goto("/mesh/packets/?packet=00000000000000a1"); await ready(page);
  await expect(detail.locator(".packet-facts .stat__label")).toHaveText(["Channel", "Name", "First heard", "Reached"], { timeout: 30000 });
  const reached = detail.locator(".packet-facts .stat").last();
  await expect(reached.locator(".stat__value")).toHaveText(mockRidge.name);
  await expect(reached.locator(".badge")).toHaveText(["1 not listening"]);
  await expect(detail.locator(".report-block h3").first()).toHaveText("Path");
  await expect(steps.first()).toHaveText(/^\s*Sent\s*Sender\s*Unknown\s*$/);
  await expect(steps.nth(4)).toHaveText(/^\s*4\s*9d\s*Unknown\s*$/);
  await expect(detail.locator(".packet-switch")).toHaveCount(0);
  await expect(detail.locator(".packet-gateways tbody tr").last().locator(".packet-status")).toHaveText("Not listening");
  await expect(detail.locator(".packet-gateways")).not.toContainText(/No copy|missed|did not hear/i);
  // On a phone the same packet is one column with nothing wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  // The trail's links are 44 px to tap there, and Back from the packet leaves the focus on its row, not on nothing.
  for (const box of await page.locator("#trail a").evaluateAll((links) => links.map((a) => a.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  // There the packet's title is the first heading seen: the list's stays for a screen reader, and the trail ends at the list, not at the text again.
  await expect(page.locator("#trail")).toHaveText("Mesh network / Packets heard");
  await expect(page.locator("#trail a")).toHaveText(["Mesh network", "Packets heard"]);
  expect(await page.locator(".grid-hero").evaluate((e) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => [...document.querySelectorAll("#content h1, #packet-detail .record-header__title")].map((h) => h.tagName))).toEqual(["H1", "H2"]);
  expect((await page.locator("#content").innerText()).match(/Radio check from the ridge/g)?.length).toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Not repeated is said as that, never as zero hops.
  await page.goto("/mesh/packets/?packet=00000000000000a3"); await ready(page);
  await expect(detail.locator(".packet-gateways tbody td[data-label='Hops']")).toHaveText("Not repeated", { timeout: 30000 });
  // With no better title than its kind, the kind is said once: as the title, not also as a tag above it.
  await expect(detail.locator(".record-header__title")).toHaveText("Channel data");
  await expect(detail.locator(".record-header .feed-item__tag")).toHaveCount(0);
  // One copy: its last hop is in the path, not also a column.
  await expect(detail.locator(".packet-gateways thead th")).toHaveText(["Gateway", "Status", "Hops", "Heard (PT)", "SNR · RSSI"]);
  // Back and forward: the focus follows the reader, never left on the page's body.
  await page.locator(".record-header__actions a").click();
  await page.locator("#packet-rows .packet-row").first().click();
  await expect(detail.locator(".record-header__title")).toBeFocused();
  await page.goBack();
  await expect(page.locator("#packet-detail .record-header")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await page.locator("#packet-rows .packet-row").first().click();
  await expect(detail.locator(".record-header__title")).toBeFocused();
  await page.locator("#trail a").last().click();
  await expect(page.locator("#packet-detail .record-header")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("a name from outside stays one bounded line: the title, the trail, the tiles and the table keep their width", async ({ page }) => {
  const hostile = "\u202E" + "W".repeat(300);
  await mockMesh(page);
  await page.route(ONE, async (route) => {
    const body = packetDetails().find((d) => d.packet.hash === "00000000000000a2")!;
    const rename = <T extends { name: string }>(n: T) => ({ ...n, name: hostile });
    return json(route, { ...body, packet: { ...body.packet, sender: rename(body.packet.sender!) }, copies: body.copies.slice(0, 1).map((c) => ({ ...c, radio: rename(c.radio), path: c.path.map((h) => (h.node ? { ...h, node: rename(h.node) } : h)) })), notHeard: body.notHeard.map(rename), unknown: [] });
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/mesh/packets/?packet=00000000000000a2"); await ready(page);
    const detail = page.locator("#packet-detail");
    await expect(detail.locator(".packet-gateways tbody tr")).toHaveCount(2, { timeout: 30000 });
    const title = (await detail.locator(".record-header__title").textContent()) ?? "";
    expect([...title].length, "the title is bounded").toBeLessThanOrEqual(100);
    expect(title).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    expect([...((await page.locator("#trail").textContent()) ?? "")].length).toBeLessThanOrEqual(90);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `no sideways scroll at ${width}`).toBe(0);
    const pane = (await detail.boundingBox())!.width;
    for (const part of [".packet-facts .stat", ".packet-gateways", ".packet-path"]) for (const box of await detail.locator(part).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))) expect(box, `${part} at ${width}`).toBeLessThanOrEqual(pane + 1);
    expect(await detail.locator(".packet-gateways").evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth), `the table does not scroll in its box at ${width}`).toBeLessThanOrEqual(1);
  }
});

test("only the newest copies were read: no gateway is said to have none, and many gateways are a select", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMesh(page);
  const body = packetDetails().find((d) => d.packet.hash === "00000000000000a2")!;
  const many = Array.from({ length: 12 }, (_, i) => ({ ...body.copies[i % 2], radio: { ...body.copies[0].radio, id: "meshcore:" + (0x20 + i).toString(16).repeat(32), name: `TEST Gateway ${i + 1}` } }));
  let answer: unknown = { ...body, packet: { ...body.packet, copiesCapped: true } };
  await page.route(ONE, (route) => json(route, answer));
  await page.goto("/mesh/packets/?packet=00000000000000a2"); await ready(page);
  const detail = page.locator("#packet-detail"), reached = detail.locator(".packet-facts .stat").last();
  await expect(reached.locator(".stat__value")).toHaveText("2 gateways", { timeout: 30000 });
  await expect(reached.locator(".badge")).toHaveText(["Newest copies only"]);
  await expect(detail.locator(".packet-gateways tbody tr").last().locator(".packet-status")).toHaveText("No copy listed");
  await expect(detail.locator(".packet-facts, .packet-gateways").first()).not.toContainText(/of 3/);
  await expect(detail.locator(".packet-gateways")).not.toContainText(/No copy$/m);
  // Twelve gateways with a copy: the choice of path is one control, not a wall of buttons.
  answer = { ...body, copies: many, notHeard: [], unknown: [] };
  await page.goto("/mesh/packets/?packet=00000000000000a2"); await ready(page);
  await expect(detail.locator(".packet-gateways tbody tr")).toHaveCount(12, { timeout: 30000 });
  await expect(detail.locator(".packet-switch .segmented__option")).toHaveCount(0);
  expect((await detail.locator(".packet-switch").boundingBox())!.height).toBeLessThanOrEqual(64);
  expect((await detail.locator("#packet-path-gateway").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await detail.locator("#packet-path-gateway").click();
  await page.getByRole("option", { name: "TEST Gateway 2", exact: true }).click();
  await expect(detail.locator(".packet-path .ds-timeline__item").last()).toContainText("TEST Gateway 2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("a record that cannot be read or is behind concludes nothing", async ({ page }) => {
  await page.route(LIST, (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.goto("/mesh/packets/"); await ready(page);
  await expect(page.locator("#packet-count")).toHaveText("The packet record could not be read.");
  expect((await page.locator(".browser-results").innerText()).match(/could not be read/g)?.length).toBe(1);
  await expect(page.locator(".browser-results").getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator(".packets-stats")).toContainText("Not known: the packet record could not be read");
  await expect(page.locator("#content")).not.toContainText(/No packets (on record|listed)/);
  await page.unroute(LIST);
  // Records stopped arriving three hours ago: the page says so and since when.
  await page.route((url) => url.pathname === "/api/v1/mesh/delivery", answer((body) => ({ ...body, stream: { ...body.stream, lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() } })));
  await page.goto("/mesh/packets/"); await ready(page);
  await expect(page.locator(".packets-warning")).toHaveText(/No gateway record since .+ PT: later packets are not listed\.$/);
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

test("older packets are not read by themselves while the list is hidden, and only a few in a row while it is shown", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMesh(page);
  // A record that never ends, two packets a page: the end of the list is always in view.
  let calls = 0;
  await page.route(LIST, (route) => {
    const n = calls++, base = packetsAnswer();
    return json(route, { ...base, truncated: true, nextBefore: `cursor-${n}`, packets: base.packets.slice(0, 2).map((p, i) => ({ ...p, hash: (0xb000 + n * 2 + i).toString(16).padStart(16, "0"), firstHeardAt: new Date(Date.now() - (n * 2 + i + 1) * 60_000).toISOString() })) });
  });
  // A phone with a packet open shows no list: nothing older is asked for, however long the packet stays open.
  await page.goto("/mesh/packets/?packet=00000000000000a1"); await ready(page);
  await expect(page.locator("#packet-detail .record-header__title")).not.toHaveText("Reading this packet…", { timeout: 30000 });
  await expect(page.locator(".browser-results")).toBeHidden();
  await page.waitForTimeout(4000);
  expect(calls, "only the first page was read").toBe(1);
  // The window widens and the list is shown beside the packet: reading by itself goes on, bounded as ever.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".browser-results")).toBeVisible();
  await expect.poll(() => calls, "a list shown again reads without a reload").toBe(6);
  await page.waitForTimeout(1500);
  expect(calls).toBe(6);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".browser-results")).toBeHidden();
  // The controls on a phone are 44 px tall.
  await page.getByRole("link", { name: "Close this packet" }).click();
  expect((await page.locator("#packet-kind").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.locator("#packet-rows .packet-row").first().click();
  await expect(page.locator(".browser-results")).toBeHidden();
  // Back at the list, a click reads a page and no run follows without the reader.
  await page.getByRole("link", { name: "Close this packet" }).click();
  await page.getByRole("button", { name: "Load older packets" }).click();
  await expect.poll(() => calls).toBeGreaterThan(6);
  await page.waitForTimeout(3000);
  expect(calls, "a click starts a bounded run, not an endless one").toBeLessThanOrEqual(12);
});
