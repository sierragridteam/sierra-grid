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
  await expect(page.locator(".channel__name")).toHaveText([/^Public\s*6 messages$/, /^#sierrahwy4\s*2 messages$/, "#fire", "#motherlode", "#sierras"]);
  await expect(page.locator("#message-count")).toHaveText(/^8 messages: every one the gateways recorded since .+ PT$/);
  const first = page.locator(".message").first();
  await expect(first.locator(".message__sender")).toContainText("Tester 1");
  await expect(first.locator(".message__text")).toHaveText("Radio check from the ridge, anyone copy?");
  await expect(first.locator(".message__meta").first()).toContainText("4 hops");
  await expect(first.locator(".message__meta").first()).toContainText("Heard by TEST Ridge Gtwy");
  await expect(first.locator(".message__meta").first()).toContainText("Text reported by one gateway");
  // Copies and wording are said apart: two gateways have it, each with its own hops, and both reported the text.
  const second = page.locator(".message").nth(1);
  await expect(second).toContainText("Heard by 2 gateways: TEST Ridge Gtwy after 2 hops; TEST Harbor Gtwy after 11 hops (late)");
  await expect(second.locator(".badge")).toHaveText("Same text reported by 2 gateways");
  // That names are unverified is said once at the top and once above the list, not in every row.
  await expect(page.locator(".grid-hero")).toContainText("nobody verifies it");
  await expect(page.locator(".messages-names")).toHaveCount(1);
  await expect(page.locator(".message").filter({ hasText: /not verified/i })).toHaveCount(0);
  await expect(page.locator(".message__sender.is-missing")).toHaveText(/No name given/);
  await expect(page.locator(".message").filter({ hasText: "Road is clear past the bridge." })).toContainText("a clock that was not set");
  // Nothing calls a gateway's absence a miss.
  await expect(page.locator(".messages-main")).not.toContainText(/missed|did not hear|not delivered/i);
  // An empty channel is what the gateways recorded, and never "silent".
  const fire = page.locator(".channel--empty").filter({ hasText: "#fire" });
  await expect(fire).toContainText(/Nothing heard on #fire since .+ PT\./);
  await expect(fire).toContainText("It is not proof that nobody used the channel.");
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
  await expect(page.locator(".message__text *, .message__sender :not(.sr-only)")).toHaveCount(0);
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
  const empty = page.locator(".channel--empty");
  await expect(empty).toContainText(/Nothing heard on #fire since .+ PT\./);
  await expect(empty).toContainText("1 gateway was not reporting for some or all of that time. What it would have heard is unknown, so this is only what the others recorded.");
  await expect(empty).not.toContainText("not proof that nobody");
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
  await expect(page.locator("#content")).not.toContainText(/Nothing heard|Nothing listed|No message/);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  // The gateways stopped sending three hours ago and the list is empty: not "nothing heard".
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([])), delivery: (route) => json(route, deliveryAnswer({ lastReceivedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() })) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".messages-warning")).toContainText(/No gateway radio has sent a record since .+ PT\. Messages sent after that are not here; that does not mean the channels were quiet\./);
  await expect(page.locator(".channel--empty")).toHaveCount(CHANNELS.length);
  await expect(page.locator(".channel--empty").first()).toContainText("The gateways' record is not current, so an empty channel here does not mean nothing was sent.");
  await expect(page.locator(".messages-main")).not.toContainText(/Nothing heard on/);
  // Which gateways are reporting could not be read: the same.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockMesh(page, { messages: (route) => json(route, messagesAnswer([])), delivery: (route) => broken(route) });
  await page.goto("/mesh/messages/"); await ready(page);
  await expect(page.locator(".channel--empty").first()).toContainText("could not be checked");
  await expect(page.locator(".messages-main")).not.toContainText(/Nothing heard on/);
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
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".messages-main a, .messages-main button, .messages-aside a, .mesh-pages a")]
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
  await expect(detail.locator(".packet-said__text")).toHaveText(HOSTILE_TEXT);
  await expect(detail.locator(".packet-said")).toContainText("Nobody verifies it");
  await expect(detail.locator(".packet-said")).toContainText("Text reported by one gateway");
  await expect(detail).toContainText("That is unknown, not missed.");
  await expect(page.locator("#packet-rows img, #packet-detail img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__grid_xss)).toBeUndefined();
  // Back to the conversation on that channel.
  await detail.getByRole("link", { name: "The conversation on Public" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/mesh/messages/?channel=Public");
});

test("the Mesh section leads with messages and the map, and no message is in what a crawler gets", async ({ page, request }) => {
  await mockMesh(page);
  await page.goto("/mesh/"); await ready(page);
  await expect(page.locator(".grid-hero .mesh-pages a")).toHaveText(["Messages on public channels", "Who the gateways hear", "Packets heard"]);
  await page.locator(".grid-hero").getByRole("link", { name: "Messages on public channels" }).click();
  await ready(page);
  expect(new URL(page.url()).pathname).toBe("/mesh/messages/");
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
