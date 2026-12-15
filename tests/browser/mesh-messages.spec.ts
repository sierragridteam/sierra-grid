import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { CHANNELS, HOSTILE_TEXT, MESSAGES, broken, deliveryAnswer, harbor, json, message, messagesAnswer, mockMesh, ready, ridge } from "./mesh-mock";

/**
 * Messages on public channels (/mesh/messages/), against invented data
 * (mesh-mock.ts): the conversation, what an empty channel may be said to
 * mean, and that a stranger's text is only ever text.
 */
const noSidewaysScroll = (page: import("@playwright/test").Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test("the conversation is a channel at a time, newest first, and every message leads to its packet", async ({ page }) => {
  await mockMesh(page);
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator("h1")).toHaveText("Messages on public channels");
  await expect(page.locator(".grid-sidebar a[aria-current='page']")).toHaveText("Mesh");
  await expect(page.locator("#trail a")).toHaveText("Mesh network");
  // Heard channels first (the newest message's leading), then the published channels with nothing.
  await expect(page.locator(".channel__name")).toHaveText([/^Public\s*6 messages$/, /^#sierrahwy4\s*2 messages$/]);
  await expect(page.locator("#message-count")).toHaveText(/^8 messages: every one the gateways recorded since .+ PT$/);
  const first = page.locator(".message").first();
  await expect(first.locator(".message__sender")).toContainText("Tester 1");
  await expect(first.locator(".message__text")).toHaveText("Radio check from the ridge, anyone copy?");
  await expect(first.locator(".message__meta").first()).toContainText("4 hops");
  await expect(first.locator(".message__heard")).toHaveText("heard by TEST Ridge Gtwy");
  // One gateway's word for the text is the plain case: no badge, and no sentence about it.
  await expect(first.locator(".message__meta .badge")).toHaveCount(0);
  // Copies and wording are said apart: two gateways have it, each with its own hops, and both reported the text.
  const second = page.locator(".message").nth(1);
  await expect(second.locator(".message__heard")).toHaveText("heard by 2 gateways");
  await expect(second.locator(".badge")).toHaveText("Same text · 2 gateways");
  // That names are unverified is the page's one caveat, said once under the title and in no row.
  await expect(page.locator(".grid-hero")).toContainText("Names are as typed, unverified.");
  await expect(page.locator(".messages-names, .grid-hero .kicker")).toHaveCount(0);
  // Everything longer is one folded block, not a card of definitions.
  await expect(page.locator(".messages-about > summary")).toHaveText("About this data");
  await expect(page.locator(".messages-about p").first()).toBeHidden();
  await page.locator(".messages-about > summary").click();
  await expect(page.locator(".messages-about")).toContainText("An empty channel is not proof nobody used it.");
  await expect(page.locator(".message").filter({ hasText: /not verified/i })).toHaveCount(0);
  await expect(page.locator(".message__sender.is-missing")).toHaveText(/No name given/);
  await expect(page.locator(".message").filter({ hasText: "Road is clear past the bridge." })).toContainText("Sender clock not set");
  // Nothing calls a gateway's absence a miss.
  await expect(page.locator(".messages-main")).not.toContainText(/missed|did not hear|not delivered/i);
  // An empty channel is what the gateways recorded, and never "silent".
  // The channels with nothing are one statement after the conversation, not a heading and a paragraph each.
  const none = page.locator(".channels-empty");
  await expect(none).toHaveCount(1);
  await expect(none).toContainText(/Nothing recorded on #fire, #motherlode and #sierras since .+ PT\./);
  await expect(none).not.toContainText(/proof|nobody/);
  expect(await none.evaluate((e) => !!(e.compareDocumentPosition([...document.querySelectorAll(".channel")].at(-1)!) & Node.DOCUMENT_POSITION_PRECEDING)), "after the channels with messages").toBe(true);
  await expect(page.locator(".channel")).toHaveCount(2);
  await expect(page.locator("#content")).not.toContainText(/silent/i);
  await expect(page.locator("#message-gateways")).toHaveText("2 gateways reporting: TEST Ridge Gtwy and TEST Harbor Gtwy.");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The drill-down: a message opens its packet on Packets heard, by hash and time.
  const href = await first.locator(".message__packet").getAttribute("href");
  const to = new URL(href!, "http://x");
  expect(to.pathname).toBe("/mesh/packets/");
  expect(to.searchParams.get("packet")).toBe(MESSAGES[0].hash);
  expect(to.searchParams.get("at")).toBe(MESSAGES[0].firstHeardAt);
});

test("a stranger's text and name are text: no element, no link, nothing runs", async ({ page }) => {
  await mockMesh(page);
  await page.goto("/mesh/messages/"); await ready(page);
  const hostile = page.locator(".message").filter({ hasText: "onerror" });
  await expect(hostile.locator(".message__text")).toHaveText(HOSTILE_TEXT);
  await expect(hostile.locator(".message__sender")).toContainText("<b>Tester</b> 3");
  await expect(page.locator(".message__text *, .message__sender bdi *, .message__sender > :not(.sr-only, bdi)")).toHaveCount(0);
  await expect(page.locator(".messages-main img, .messages-main b")).toHaveCount(0);
  // The only link in a message is the page's own, to its packet: a URL someone typed is not one.
  expect(await page.locator(".message a").evaluateAll((links) => links.filter((a) => !a.classList.contains("message__packet")).length)).toBe(0);
  expect(await page.evaluate(() => (window as any).__grid_xss)).toBeUndefined();
});

test("the channel filter is in the address, and an empty channel says less when a gateway was not reporting", async ({ page }) => {
  await mockMesh(page, { delivery: (route) => json(route, deliveryAnswer({ reporting: [ridge], quiet: [harbor] })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await page.getByRole("radio", { name: "#sierrahwy4" }).check();
  await expect.poll(() => new URL(page.url()).searchParams.get("channel")).toBe("#sierrahwy4");
  await ready(page);
  await expect(page.locator(".channel__name")).toHaveText([/^#sierrahwy4\s*2 messages$/]);
  await expect(page.locator(".message")).toHaveCount(2);
  await expect(page.locator("#message-count")).toHaveText(/^2 messages on #sierrahwy4: every one/);
  // A gateway that is down is unknown: the empty channel is only what the others recorded.
  await page.goto("/mesh/messages/?channel=%23fire"); await ready(page);
  const empty = page.locator(".channels-empty");
  await expect(empty).toContainText(/Nothing recorded on #fire since .+ PT\./);
  await expect(empty).toContainText("1 gateway not reporting now.");
  await expect(page.locator("#message-gateways")).toContainText("1 other not reporting now: what it hears is unknown.");
  await expect(empty.getByRole("link", { name: "Show every channel" })).toBeVisible();
  // A channel the service does not publish is refused; the address is put right.
  await page.goto("/mesh/messages/?channel=%23nosuch"); await ready(page);
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(page.locator(".message")).toHaveCount(MESSAGES.length);
  // What does not look like a channel never reaches the service.
  await page.goto("/mesh/messages/?channel=%3Cscript%3E"); await ready(page);
  expect(new URL(page.url()).search).toBe("");
});

test("a read that failed or a record that is behind concludes nothing about any channel", async ({ page }) => {
  await mockMesh(page, { messages: (route) => broken(route) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator("#message-count")).toHaveText("The messages could not be read.");
  await expect(page.locator(".messages-main")).toContainText("Nothing here says what was or was not said on any channel.");
  await expect(page.locator(".channel")).toHaveCount(0);
  await expect(page.locator("#content")).not.toContainText(/Nothing heard|Nothing recorded|Nothing listed|No message/);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  // The gateways stopped sending three hours ago and the list is empty: not "nothing heard".
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([])), delivery: (route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".messages-warning")).toContainText(/No gateway radio has sent a record since .+ PT\. Messages sent after that are not here; that does not mean the channels were quiet\./);
  await expect(page.locator(".channels-empty")).toContainText(`Nothing listed on ${CHANNELS.slice(0, -1).join(", ")} and ${CHANNELS.at(-1)}.`);
  await expect(page.locator(".channels-empty")).toContainText("The gateways' record is not current.");
  await expect(page.locator(".messages-main")).not.toContainText(/Nothing (heard|recorded) on/);
  // Which gateways are reporting could not be read: the same.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([])), delivery: (route) => broken(route) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".channels-empty")).toContainText("could not be checked");
  await expect(page.locator(".messages-main")).not.toContainText(/Nothing (heard|recorded) on/);
  // The service publishes no channel: said as that.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([], { channels: [] })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".browser-empty h2")).toHaveText("No channel is published");
});

test("older messages are read a page at a time, and nothing is called complete before the end", async ({ page }) => {
  const older = [message(21, 300, { text: "An older invented message." }), message(22, 320, { text: "The oldest invented message." })];
  await mockMesh(page, { messages: (route, url) => (url.searchParams.get("before") === "cursor-1" ? json(route, messagesAnswer(older)) : json(route, messagesAnswer(MESSAGES.slice(0, 3), { truncated: true, nextBefore: "cursor-1" }))) });
  await page.goto("/mesh/messages/"); await ready(page);
  // The whole kept record is asked for, and the newest part is not called all of it. (The rest may be read at once: the list loads as it nears its end.)
  await expect(page.locator(".message")).toHaveCount(5, { timeout: 15000 });
  await expect(page.locator("#message-count")).toHaveText(/^5 messages: every one the gateways recorded since/);
  await expect(page.locator(".message").last().locator(".message__text")).toHaveText("The oldest invented message.");
});

test("a phone: the conversation leads, nothing scrolls sideways, and what can be tapped is 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([message(1, 5, { text: "Averyveryveryverylongunbrokenwordthatcannotwrapunlessitisallowedtoanywhere_0123456789_0123456789", senderName: "Alongunbrokensendernamethatgoesonandonandonandonandon_0123456789" }), ...MESSAGES.slice(1)])) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".message").first()).toBeVisible();
  await noSidewaysScroll(page);
  expect((await page.locator(".message").first().boundingBox())!.y, "the first message is on the first screen").toBeLessThan(844);
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".messages-main a, .messages-main button, .messages-aside a")]
    .filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || "").trim().slice(0, 30), h: Math.round(e.getBoundingClientRect().height) })).filter((r) => r.h < 44));
  expect(small, "tap targets").toEqual([]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("Packets heard shows a message's text on its packet, as text, and stays the drill-down", async ({ page }) => {
  const said = { channel: "Public", text: HOSTILE_TEXT, senderName: "Tester 3", sentAt: new Date().toISOString(), corroboratedBy: 1 };
  const packet = (hash: string, message: typeof said | null) => ({ hash, firstHeardAt: new Date(Date.now() - 60_000).toISOString(), kind: message ? "CHANNEL_TEXT" : "ADVERT", route: "FLOOD", receivers: 1, maxHops: 3, firstHops: 3, copiesCapped: false, check: null, sender: null, message });
  const withText = packet("00000000000000c1", said), plain = packet("00000000000000c2", null);
  await mockMesh(page);
  await page.route((url) => url.pathname === "/api/v1/mesh/packets", (route) => json(route, { from: new Date(Date.now() - 7 * 86_400_000).toISOString(), to: new Date().toISOString(), keptSince: null, packets: [withText, plain], nextBefore: "", truncated: false, scanLimited: false, scope: { kind: "ALL", radiusKm: null } }));
  await page.route((url) => url.pathname === `/api/v1/mesh/packets/${withText.hash}`, (route) => json(route, { packet: withText, copies: [{ radio: ridge, heardAt: withText.firstHeardAt, hops: 0, path: [], snr: 9, rssi: -80, late: false, timesHeard: 1 }], notHeard: [], unknown: [harbor], links: [] }));
  await page.goto("/mesh/packets/"); await ready(page);
  const rows = page.locator("#packet-rows .packet-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".packet-row__said")).toContainText(HOSTILE_TEXT);
  await expect(rows.nth(1).locator(".packet-row__said")).toHaveCount(0);
  await rows.first().click();
  const detail = page.locator("#packet-detail");
  // The text is the packet's title, as text; the name is marked, not explained.
  await expect(detail.locator(".record-header__title")).toHaveText(HOSTILE_TEXT);
  await expect(detail.locator(".record-header__title *")).toHaveCount(0);
  const facts = detail.locator(".packet-facts .stat");
  await expect(facts.filter({ hasText: "Name" })).toContainText("Tester 3");
  await expect(facts.filter({ hasText: "Name" }).locator(".badge")).toHaveText("Unverified");
  // A gateway that was not listening is a status, never a miss.
  const quiet = detail.locator(".packet-gateways tbody tr").filter({ hasText: "TEST Harbor Gtwy" });
  await expect(quiet.locator(".packet-status")).toHaveText("Not listening");
  await expect(detail.locator(".packet-gateways")).not.toContainText(/No copy|missed|did not hear/i);
  await detail.locator(".packet-details > summary").click();
  await expect(detail.locator(".packet-details dl")).toContainText(/Text reported by\s*1 gateway/);
  await expect(page.locator("#packet-rows img, #packet-detail img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__grid_xss)).toBeUndefined();
  // Back to the conversation on that channel.
  await detail.getByRole("link", { name: "Messages on Public" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/mesh/messages/?channel=Public");
});

test("messages are reached from the Mesh page and return by the trail, and no message is in what a crawler gets", async ({ page, request }) => {
  await mockMesh(page);
  await page.goto("/mesh/"); await ready(page);
  await page.locator(".mesh-traffic").getByRole("link", { name: "Messages on public channels" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname).toBe("/mesh/messages/");
  // No strip of sibling pages: the trail leads back, and the card about the gateways leads to what they hear.
  await expect(page.locator(".grid-hero a, .mesh-pages")).toHaveCount(0);
  await expect(page.locator("#trail a")).toHaveText("Mesh network");
  await expect(page.locator(".messages-aside").getByRole("link", { name: "What the gateways hear" })).toHaveAttribute("href", "/mesh/reach/");
  for (const path of ["/mesh/messages/", "/mesh/reach/"]) {
    const body = await (await request.get(path)).text();
    expect(body).toMatch(/<meta name="robots" content="noindex"/);
    expect(body).not.toMatch(/class="message"|message__text|Tester \d/);
  }
  expect(await (await request.get("/mesh/messages/")).text()).toContain("No message is reproduced here.");
  for (const file of ["/sitemap.xml", "/llms.txt"]) {
    const text = await (await request.get(file)).text();
    expect(text).not.toContain("/mesh/messages");
    expect(text).not.toContain("/mesh/reach");
  }
});

test("the list stops asking when asking gets it nowhere: a cursor that does not advance, a page with nothing new", async ({ page }) => {
  // The service names the same place to continue from every time.
  let calls = 0;
  await mockMesh(page, { messages: (route) => { calls++; return json(route, messagesAnswer(MESSAGES.slice(0, 3), { truncated: true, nextBefore: "same" })); } });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".messages-stuck")).toHaveText("The service gave the same place to continue from twice, so older messages were not read. This is not the whole record.", { timeout: 15000 });
  await page.waitForTimeout(2500);
  expect(calls, "the first page, then one older page").toBe(2);
  // Not called complete, and an empty channel is not concluded from an unread record.
  await expect(page.locator("#message-count")).toHaveText(/^The 3 newest messages/);
  await expect(page.locator("#content")).not.toContainText(/That is every message|Nothing recorded on/);
  // The cursor advances but every page holds only what is already listed: one look, then it is the reader's to ask.
  await page.unrouteAll({ behavior: "ignoreErrors" }); calls = 0;
  await mockMesh(page, { messages: (route) => { calls++; return json(route, messagesAnswer(MESSAGES.slice(0, 3), { truncated: true, nextBefore: "cursor-" + calls })); } });
  await page.goto("/mesh/messages/"); await ready(page);
  const further = page.getByRole("button", { name: "Keep looking further back" });
  await expect(further).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(2500);
  expect(calls).toBe(2);
  await further.click();
  await expect.poll(() => calls).toBe(3);
  await page.waitForTimeout(1500);
  expect(calls, "one request a press").toBe(3);
  // Empty pages with more behind them: a bounded look, then the reader's.
  await page.unrouteAll({ behavior: "ignoreErrors" }); calls = 0;
  await mockMesh(page, { messages: (route) => { calls++; return json(route, messagesAnswer([], { truncated: true, nextBefore: "cursor-" + calls, scanLimited: true })); } });
  await page.goto("/mesh/messages/"); await ready(page);
  await page.waitForTimeout(3000);
  expect(calls).toBeLessThanOrEqual(5);
});

test("a text of stacked marks or hundreds of lines stays a message: nothing scrolls sideways and no row is a column", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = String.fromCodePoint(0x0301), blank = String.fromCodePoint(0x3164);
  const hostile = [
    message(31, 5, { text: "Z" + mark.repeat(600), senderName: "Example One" }),
    message(32, 6, { text: Array.from({ length: 499 }, () => "x").join("\n"), senderName: "Example Two" }),
    message(33, 7, { text: "W".repeat(900), senderName: "M".repeat(200) }),
    message(34, 8, { text: "An invented message with a blank name.", senderName: blank + blank }),
  ];
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer(hostile, { channels: ["Public"] })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".message")).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const heights = await page.locator(".message").evaluateAll((rows) => rows.map((r) => Math.round(r.getBoundingClientRect().height)));
  // Stacked marks and one-letter lines take a few lines each; 900 letters wrap to the lines they need and no more.
  expect(heights[0], "stacked marks").toBeLessThan(260);
  expect(heights[1], "499 lines").toBeLessThan(700);
  expect(heights[2], "900 letters, cut to a message's length").toBeLessThan(700);
  const overflow = await page.locator(".message__text").first().evaluate((e) => { const r = e.getBoundingClientRect(), p = e.closest(".message")!.getBoundingClientRect(); return [Math.round(r.right - p.right), getComputedStyle(e).overflowX]; });
  expect(overflow[0]).toBeLessThanOrEqual(0);
  expect(["clip", "hidden"]).toContain(overflow[1]);
  expect(await page.locator(".message__text").nth(1).evaluate((e) => [...e.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!.textContent)).toMatch(/^x\nx\nx\nx\nx\nx( x)+$/);
  // A cut is a label beside the text, with words for a screen reader, and the message says it is not as typed.
  const cutRow = page.locator(".message").nth(1);
  await expect(cutRow.locator(".text-cut")).toHaveText("cut here: the rest of this text is not shown");
  await expect(cutRow.locator(".text-cut")).toBeVisible();
  await expect(cutRow.locator(".message__tidied")).toHaveText("Text cut");
  await expect(page.locator(".message").first().locator(".message__tidied")).toHaveText("Text tidied");
  await expect(page.locator(".message").first().locator(".text-cut")).toHaveCount(0);
  await expect(page.locator(".message").nth(3).locator(".message__tidied")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // A name of characters that draw nothing is no name.
  await expect(page.locator(".message").nth(3).locator(".message__sender")).toHaveText("Name as typed: No name given");
});

test("a right-to-left name cannot reorder the text beside it on Packets heard", async ({ page }) => {
  await mockMesh(page);
  const rtl = String.fromCodePoint(0x05d0, 0x05d1, 0x05d2);
  const at = new Date(Date.now() - 60_000).toISOString();
  const packet = { hash: "00000000000000b7", firstHeardAt: at, kind: "CHANNEL_TEXT", route: "FLOOD", receivers: 1, maxHops: 2, firstHops: 2, copiesCapped: false, check: null, sender: null, message: { channel: "Public", text: "123 invented text", senderName: rtl, sentAt: at, corroboratedBy: 1 } };
  await page.route((url) => url.pathname === "/api/v1/mesh/packets", (route) => json(route, { from: new Date(Date.now() - 7 * 86_400_000).toISOString(), to: new Date().toISOString(), keptSince: null, packets: [packet], nextBefore: "", truncated: false, scanLimited: false, scope: { kind: "ALL", radiusKm: null } }));
  await page.goto("/mesh/packets/"); await ready(page);
  const said = page.locator(".packet-row__said").first();
  await expect(said).toBeVisible();
  expect(await said.locator("bdi.packet-row__sender").evaluate((e) => getComputedStyle(e).unicodeBidi)).toBe("isolate");
  expect(await said.locator("bdi.packet-row__text").evaluate((e) => getComputedStyle(e).unicodeBidi)).toBe("isolate");
  // The name is drawn before the text, whatever its direction.
  const order = await said.evaluate((e) => [e.querySelector(".packet-row__sender")!.getBoundingClientRect().left, e.querySelector(".packet-row__text")!.getBoundingClientRect().left]);
  expect(order[0]).toBeLessThan(order[1]);
});

test("marks joined by zero-width joiners are still one bounded character, and a lone joiner is no name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = String.fromCodePoint(0x0301), zwj = String.fromCodePoint(0x200d);
  const stack = "Z" + (mark.repeat(4) + zwj).repeat(120);
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([message(41, 5, { text: stack, senderName: zwj }), message(42, 6, { text: zwj, senderName: stack })], { channels: ["Public"] })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".message")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const first = page.locator(".message").first();
  expect((await first.locator(".message__text").evaluate((e) => [...(e.textContent ?? "")].length))).toBeLessThanOrEqual(16);
  await expect(first.locator(".message__sender")).toHaveText("Name as typed: No name given");
  await expect(first.locator(".message__tidied")).toHaveText("Text tidied");
  await expect(page.locator(".message").nth(1).locator(".message__text")).toHaveText("(no readable text)");
  for (const h of await page.locator(".message").evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height))) expect(h).toBeLessThan(260);
});

test("an announcement's node link in the open packet is 44 px to tap, whatever the node is called", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockMesh(page);
  const at = new Date(Date.now() - 60_000).toISOString();
  const packet = { hash: "00000000000000d1", firstHeardAt: at, kind: "ADVERT", route: "FLOOD", receivers: 1, maxHops: 1, firstHops: 1, copiesCapped: false, check: null, sender: { id: "meshcore:" + "d4".repeat(32), name: "i", placeIds: [] }, message: null };
  await page.route((url) => url.pathname === "/api/v1/mesh/packets", (route) => json(route, { from: new Date(Date.now() - 7 * 86_400_000).toISOString(), to: new Date().toISOString(), keptSince: null, packets: [packet], nextBefore: "", truncated: false, scanLimited: false, scope: { kind: "ALL", radiusKm: null } }));
  await page.route((url) => url.pathname === `/api/v1/mesh/packets/${packet.hash}`, (route) => json(route, { packet, copies: [{ radio: ridge, heardAt: at, hops: 1, path: [], snr: 9, rssi: -80, late: false, timesHeard: 1 }], notHeard: [], unknown: [harbor], links: [] }));
  await page.goto(`/mesh/packets/?packet=${packet.hash}&at=${encodeURIComponent(at)}`); await ready(page);
  await expect(page.locator("#packet-detail .record-header__title")).toHaveText("Announcement from i");
  const link = page.locator("#packet-detail .packet-path a").first();
  await expect(link).toHaveText("i");
  const box = await link.evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  expect(box[0]).toBeGreaterThanOrEqual(44);
  expect(box[1]).toBeGreaterThanOrEqual(44);
});
