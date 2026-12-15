import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT, ABOUT_DATA, CAVEAT, PACKET_KINDS, TITLE_MAX, gatewayRows, hopSpread, hopSummary, hopWords, hopsText, isPacketHash, kindWords, linkRows, listCount, listEmpty, listEnd, mostHopsText, outOf, packetClock, packetDay,
  packetFacts, packetFailure, lastHopsDiffer, named, packetKey, packetReach, packetRow, packetTitle, pathSteps, reporting, showHeardBy, signalShort, signalText, STREAM_STALE_MS,
} from "../src/lib/mesh-packets.ts";

const now = Date.parse("2026-12-10T20:35:00Z");
const pinebrook = { id: "meshcore:22ab", name: "SIERRA Pinebrook Gtwy" }, eagle = { id: "meshcore:0b0b", name: "SIERRA Eagle Gtwy" }, alpine = { id: "meshcore:1312", name: "SIERRA Lake Alpine Gtwy" };
const packet = (over = {}) => ({ hash: "33a3b8e10c53b900", firstHeardAt: "2026-12-10T19:53:39.039Z", kind: "CHANNEL_TEXT", route: "FLOOD", receivers: 1, maxHops: 3, check: null, copiesCapped: false, ...over });
const hop = (prefix, candidates, node = null) => ({ prefix, candidates, node });
const copy = (radio, path, over = {}) => ({ radio, heardAt: "2026-12-10T19:53:39.039Z", hops: path.length, path, snr: 12, rssi: -50, late: false, timesHeard: 1, ...over });
const delivery = (over = {}) => ({ state: "ready", value: { stream: { lastReceivedAt: "2026-12-10T20:33:30Z", rolledUpThrough: "2026-12-10T20:00:00Z" }, receivers: [{ ...pinebrook, lastHeardHour: "2026-12-10T19:00:00Z" }], ...over } });

test("times are 24-hour Pacific to the second, and a day is named for the list's headings", () => {
  assert.equal(packetClock("2026-12-10T19:53:39.039Z"), "11:53:39");
  assert.equal(packetClock("2026-12-11T07:05:01Z"), "23:05:01");
  assert.equal(packetDay("2026-12-11T07:05:01Z"), "Thu, Dec 10");
  assert.equal(packetClock("nonsense"), "time not recorded");
});

test("a kind is said in plain words, and one this page does not know is still a packet", () => {
  assert.equal(kindWords("ADVERT").label, "Node announcement");
  assert.equal(kindWords("CHANNEL_TEXT").label, "Channel message");
  assert.match(kindWords("CHANNEL_TEXT").gloss, /shown only for the public channels the Grid publishes; any other channel's is not held/);
  assert.equal(kindWords("SOMETHING_NEW").label, "Broadcast packet");
  // The filter's entries are written out, not made by adding an s.
  assert.deepEqual(PACKET_KINDS.map((k) => kindWords(k).filter), ["Node announcements", "Channel messages", "Channel data", "Radio checks"]);
});

test("only a 16-character hex id is a packet id", () => {
  assert.ok(isPacketHash("33a3b8e10c53b900"));
  for (const bad of ["", "33a3", "33A3B8E10C53B900", "33a3b8e10c53b90g", "33a3b8e10c53b9000", "../packets"]) assert.ok(!isPacketHash(bad), bad);
});

test("hops: none is not zero, and zero is heard directly", () => {
  assert.equal(hopsText(null), "Not repeated");
  assert.equal(hopsText(0), "Direct");
  assert.equal(hopsText(1), "1 hop");
  assert.equal(hopsText(35), "35 hops");
});

test("a row's hops are the most any copy took, so it says up to: the open packet's first copy can be fewer", () => {
  const row = packetRow(packet({ maxHops: 35 }));
  assert.deepEqual([row.time, row.kind, row.hops, row.hopsFull, row.heard], ["11:53:39", "Channel message", "up to 35", "up to 35 hops", "1 radio"]);
  assert.deepEqual(mostHopsText(1), { short: "up to 1", full: "up to 1 hop" });
  assert.deepEqual(mostHopsText(0), { short: "Direct", full: "heard directly" }, "no copy took a hop: every one was direct");
  assert.deepEqual(mostHopsText(null), { short: "Not repeated", full: "not repeated" });
  // The row and the headline of the same packet: 3 at most in the list, 2 for the first copy. Neither denies the other.
  const p = packet({ maxHops: 3 });
  const d = { packet: p, copies: [copy(pinebrook, [hop("7b", 4), hop("cb", 5)], { timesHeard: 2 })], notHeard: [], unknown: [], links: [] };
  assert.equal(packetRow(p).hops, "up to 3");
  assert.equal(packetReach(d).sub, "2 hops");
  assert.equal(packetFacts(p)[2].value, "3 hops", "the longest path is its own fact, in the details");
  assert.equal(row.key, packetKey(packet()));
  assert.ok(!showHeardBy([packet()], 1), "one radio, one receiver each: the column would repeat itself");
  assert.ok(showHeardBy([packet()], 2));
  assert.ok(showHeardBy([packet({ receivers: 2 })], 1), "a packet two radios recorded is worth the column whatever is reporting now");
});

test("with several radios a row says how many heard it out of those reporting, never fewer than heard it", () => {
  assert.equal(packetRow(packet({ receivers: 2 }), 3).heard, "2 of 3 radios");
  assert.equal(packetRow(packet({ receivers: 3 }), 2).heard, "3 of 3 radios", "a radio that began reporting within the hour is not counted yet; the packet's own count stands");
  assert.equal(packetRow(packet({ receivers: 2 })).heard, "2 radios", "no denominator for a packet the count of radios is not about");
  const recentFrom = Date.parse("2026-12-09T20:00:00Z");
  assert.equal(outOf(packet(), 3, recentFrom), 3);
  assert.equal(outOf(packet({ firstHeardAt: "2026-12-05T10:00:00Z" }), 3, recentFrom), undefined, "how many were listening five days ago is not what is reporting now");
  assert.equal(outOf(packet(), 1, recentFrom), undefined);
  assert.equal(outOf(packet(), 3, NaN), undefined, "delivery not read: no denominator");
});

test("the typical path is the middle of the listed packets, and packets that were not flooded are left out", () => {
  assert.deepEqual(hopSpread([packet({ maxHops: 4 }), packet({ maxHops: 35 }), packet({ maxHops: 8 }), packet({ maxHops: null })]), { median: 8, min: 4, max: 35, count: 3 });
  assert.equal(hopSpread([packet({ maxHops: null })]), undefined);
  assert.equal(hopSpread([]), undefined);
});

test("the longest-path figure is named for what it is, and is not a number when the record was not read", () => {
  const some = hopSummary([packet({ maxHops: 4 }), packet({ maxHops: 35 }), packet({ maxHops: 8 })], { loading: false, failed: false });
  assert.equal(some.value, "8 hops typical");
  assert.equal(some.sub, "4 to 35 in the 3 listed");
  assert.equal(some.line, "Longest path: typically 8 hops.");
  assert.deepEqual(hopSummary([], { loading: false, failed: true }), { value: "—", sub: "Not known: the packet record could not be read", line: "" });
  assert.equal(hopSummary([], { loading: true, failed: false }).value, "…");
  assert.equal(hopSummary([], { loading: false, failed: false }).sub, "No repeated packet in the list");
});

test("one radio reporting: it is named", () => {
  const r = reporting(delivery(), now);
  assert.deepEqual([r.state, r.value, r.sub, r.warning], ["current", "1", "SIERRA Pinebrook Gtwy", ""]);
  assert.equal(r.line, "1 gateway radio reporting: SIERRA Pinebrook Gtwy.");
});

test("several radios: those with a recent hour are reporting; one that fell silent is said apart with when", () => {
  const r = reporting(delivery({ receivers: [{ ...pinebrook, lastHeardHour: "2026-12-10T19:00:00Z" }, { ...eagle, lastHeardHour: "2026-12-10T18:00:00Z" }, { ...alpine, lastHeardHour: "2026-12-08T03:00:00Z" }] }), now);
  assert.equal(r.value, "2");
  assert.deepEqual(r.radios.map((x) => x.name), ["SIERRA Pinebrook Gtwy", "SIERRA Eagle Gtwy"]);
  assert.equal(r.sub, "SIERRA Pinebrook Gtwy and SIERRA Eagle Gtwy · 1 other radio last reported Dec 7, 19:00 PT");
});

test("a record that is behind is said so, with when it stopped, and never as a quiet mesh", () => {
  const r = reporting(delivery({ stream: { lastReceivedAt: new Date(now - STREAM_STALE_MS - 60_000).toISOString(), rolledUpThrough: "2026-12-10T20:00:00Z" } }), now);
  assert.equal(r.state, "behind");
  // No count is given as fact: not in the tile, not in the line, and none for a row to be "of".
  assert.deepEqual([r.value, r.radios.length, r.line], ["Not known", 0, "Which gateway radios are reporting is not known."]);
  assert.ok(!/\d radio/.test(r.sub), r.sub);
  // The same when the hourly figures stopped too (the radio's last hour is then as new as they reach).
  const stuck = reporting(delivery({ stream: { lastReceivedAt: "2026-12-07T20:00:00Z", rolledUpThrough: "2026-12-07T20:00:00Z" }, receivers: [{ ...pinebrook, lastHeardHour: "2026-12-07T19:00:00Z" }] }), now);
  assert.deepEqual([stuck.state, stuck.value, stuck.radios.length], ["behind", "Not known", 0]);
  assert.equal(r.warning, "No gateway record since Dec 10, 12:14 PT: later packets are not listed.");
  const silent = reporting(delivery({ stream: { lastReceivedAt: null, rolledUpThrough: null } }), now);
  assert.deepEqual([silent.state, silent.value], ["silent", "None"]);
  assert.equal(silent.warning, "No gateway radio is sending a record: recent packets are not listed.");
});

test("which radios are reporting is unknown when it could not be read, not none", () => {
  assert.deepEqual([reporting({ state: "failed" }, now).state, reporting({ state: "failed" }, now).value], ["unknown", "Not known"]);
  assert.equal(reporting({ state: "loading" }, now).value, "…");
});

// The page asks for the whole kept record; the service answers where what it read starts (`from`).
const week = "2026-12-03T20:00:00Z", dayAgo = "2026-12-09T20:35:00Z";
const listed = (over = {}) => ({ loading: false, failed: false, packets: [packet(), packet({ hash: "15117f97ef3c6427", firstHeardAt: "2026-12-05T03:10:00.000Z" })], more: false, kind: "", from: week, stream: "current", ...over });

test("the count line says what is shown, and 'every one' only of the window read to its end", () => {
  // A record a week deep, read to its end: packets from days ago are in it, and the sentence reaches that far.
  assert.equal(listCount(listed()), "2 packets: every one recorded since Dec 3, 12:00 PT");
  assert.equal(listEnd(listed()), "Every packet recorded since Dec 3, 12:00 PT.");
  // The same list out of an answer that only read the last day says a day, not a week.
  assert.equal(listCount(listed({ from: dayAgo })), "2 packets: every one recorded since Dec 9, 12:35 PT");
  assert.equal(listEnd(listed({ from: dayAgo })), "Every packet recorded since Dec 9, 12:35 PT.");
  // Older pages unread: no "every", no end.
  assert.equal(listCount(listed({ more: true })), "The 2 newest packets; the record goes back to Dec 3, 12:00 PT");
  assert.equal(listEnd(listed({ more: true })), "");
  // No answered start: nothing is called complete.
  assert.equal(listCount(listed({ from: null })), "2 packets");
  assert.equal(listEnd(listed({ from: null })), "");
  assert.equal(listCount(listed({ kind: "ADVERT" })), "2 node announcements: every one recorded since Dec 3, 12:00 PT");
  assert.equal(listCount(listed({ packets: [packet()], kind: "CHANNEL_DATA" })), "1 channel data packet: every one recorded since Dec 3, 12:00 PT");
  assert.equal(listEnd(listed({ kind: "RADIO_CHECK" })), "Every radio check recorded since Dec 3, 12:00 PT.");
  assert.equal(listCount(listed({ packets: [packet()], more: true })), "The newest packet; the record goes back to Dec 3, 12:00 PT");
  assert.equal(listCount(listed({ packets: [], loading: true })), "Reading the packet record…");
  assert.equal(listCount(listed({ packets: [], failed: true })), "The packet record could not be read.");
});

test("'none' is never said while older pages are unread", () => {
  for (const kind of ["", "RADIO_CHECK", "ADVERT"]) {
    const s = listed({ packets: [], more: true, kind });
    const said = `${listCount(s)} ${listEmpty(s).title} ${listEmpty(s).text} ${listEnd(s)}`;
    assert.ok(!/on record(?!”)|recorded none|None was recorded|every/i.test(said), said);
    assert.match(listEmpty(s).title, /found so far$/);
    assert.match(listEmpty(s).text, /Older packets have not been read, so this is not “none on record”\./);
  }
  assert.equal(listCount(listed({ packets: [], more: true, kind: "RADIO_CHECK" })), "No radio checks in the part of the record read so far; older packets have not been read.");
});

test("an empty list read to its end concludes only for the window read, and only while records were arriving", () => {
  const empty = listed({ packets: [] });
  assert.equal(listEmpty(empty).text, "None recorded since Dec 3, 12:00 PT.");
  assert.match(listEmpty({ ...empty, from: dayAgo }).text, /^None recorded since Dec 9, 12:35 PT\./);
  assert.match(listEmpty({ ...empty, from: null }).text, /nothing is concluded/);
  for (const stream of ["behind", "silent"]) assert.equal(listEmpty({ ...empty, stream }).text, "The record is not current: not “none sent”.", stream);
  assert.match(listEmpty({ ...empty, stream: "unknown" }).text, /could not be checked: not “none sent”/);
  // Still reading which radios report: neither a conclusion nor a claim that the check failed.
  assert.equal(listEmpty({ ...empty, stream: "loading" }).text, "Checking whether the gateway radios' record is current…");
  const checks = listEmpty({ ...empty, kind: "RADIO_CHECK" });
  assert.equal(checks.title, "No radio checks on record");
  assert.match(checks.text, /^None recorded since Dec 3, 12:00 PT\. SIERRA has not turned them on\.$/);
});

test("a repeater is named only when the API names it; otherwise its prefix and a short label of why", () => {
  assert.deepEqual(hopWords(hop("7b", 4)), { label: "7b", chip: "1 of 4", named: false });
  assert.deepEqual(hopWords(hop("a71c", 1, { id: "meshcore:a71c", name: "TEST Named Repeater" })), { label: "TEST Named Repeater", chip: "", named: true, id: "meshcore:a71c" });
  // One known node has the prefix, but the API does not name it: not named here either.
  assert.deepEqual(hopWords(hop("5c", 1)), { label: "5c", chip: "1 known", named: false });
  assert.deepEqual(hopWords(hop("ff", 0)), { label: "ff", chip: "Unknown", named: false });
  // A name given for a prefix several nodes share is not taken.
  assert.equal(hopWords(hop("7b", 4, { id: "meshcore:7b", name: "TEST Guess" })).named, false);
});

test("a path runs from the sender through each repeater to the gateway, and the sender is known only where the record is certain", () => {
  const p = packet(), c = copy(pinebrook, [hop("7b", 4), hop("a71c", 1, { id: "meshcore:a71c", name: "TEST Named Repeater" }), hop("ff", 0)]);
  const path = pathSteps(c, p);
  assert.deepEqual(path.steps.map((x) => [x.role, x.label, x.chip]), [["sender", "Sender", "Unknown"], ["repeater", "7b", "1 of 4"], ["repeater", "TEST Named Repeater", ""], ["repeater", "ff", "Unknown"], ["receiver", "SIERRA Pinebrook Gtwy", ""]]);
  assert.deepEqual(path.steps.slice(1, 4).map((x) => x.n), [1, 2, 3]);
  assert.equal(path.text, "Sender (unknown), then 7b (1 of 4), then TEST Named Repeater, then ff (unknown), then SIERRA Pinebrook Gtwy");
  // A radio check names its sending radio, an announcement its own node; a message's typed name is never the sender.
  assert.deepEqual(pathSteps(c, packet({ kind: "RADIO_CHECK", check: { sender: eagle, sentAt: p.firstHeardAt } })).steps[0], { role: "sender", label: "SIERRA Eagle Gtwy", chip: "", id: eagle.id });
  assert.equal(pathSteps(c, packet({ kind: "ADVERT", sender: alpine })).steps[0].label, "SIERRA Lake Alpine Gtwy");
  assert.equal(pathSteps(c, packet({ message: { channel: "Public", text: "x", senderName: "Somebody", sentAt: p.firstHeardAt, corroboratedBy: 1 } })).steps[0].chip, "Unknown");
  // Not flooded: no hops to count, said on the gateway.
  assert.deepEqual(pathSteps(copy(pinebrook, [], { hops: null }), p).steps.map((x) => x.chip), ["Unknown", "Not repeated"]);
});

test("a packet's title is its text, or its kind and whose it certainly is", () => {
  assert.deepEqual(packetTitle(packet(), "Radio check, anyone copy?"), { title: "Radio check, anyone copy?", cut: false });
  const long = packetTitle(packet(), "x".repeat(300));
  assert.equal([...long.title].length, TITLE_MAX + 1); assert.equal(long.cut, true); assert.ok(long.title.endsWith("…"));
  assert.deepEqual(packetTitle(packet(), "first line\nsecond"), { title: "first line…", cut: true });
  assert.equal(packetTitle(packet({ kind: "ADVERT", sender: alpine })).title, "Announcement from SIERRA Lake Alpine Gtwy");
  assert.equal(packetTitle(packet({ kind: "ADVERT" })).title, "Node announcement");
  assert.equal(packetTitle(packet({ kind: "RADIO_CHECK", check: { sender: eagle, sentAt: "" } })).title, "Radio check from SIERRA Eagle Gtwy");
  assert.equal(packetTitle(packet()).title, "Channel message");
  assert.equal(packetTitle(packet({ kind: "SOMETHING_NEW" })).title, "Broadcast packet");
});

test("signal is the last hop's, with a true minus sign", () => {
  assert.equal(signalText({ snr: -7.25, rssi: -112 }), "SNR −7.2 dB · RSSI −112 dBm");
  assert.equal(signalShort({ snr: 11.75, rssi: -41 }), "11.8 dB · −41 dBm");
});

test("the headline: one gateway is named; several are counted out of those listening; unknown is a label, never a miss", () => {
  const one = { packet: packet(), copies: [copy(pinebrook, [hop("7b", 4), hop("c0", 9), hop("5c", 1)])], notHeard: [], unknown: [], links: [] };
  assert.deepEqual(packetReach(one), { value: "SIERRA Pinebrook Gtwy", sub: "3 hops", chips: [] });
  // A gateway that was not listening is not in the count: it is a label.
  assert.deepEqual(packetReach({ ...one, unknown: [eagle] }), { value: "SIERRA Pinebrook Gtwy", sub: "3 hops", chips: ["1 not listening"] });
  const several = { packet: packet({ receivers: 2 }), copies: [copy(pinebrook, [hop("7b", 4)]), copy(eagle, [hop("7b", 4), hop("c0", 9), hop("5c", 1)])], notHeard: [alpine], unknown: [{ id: "meshcore:0f", name: "TEST Dorrington Gtwy" }], links: [] };
  assert.deepEqual(packetReach(several), { value: "2 of 3 gateways", sub: "1 to 3 hops", chips: ["1 not listening"] });
  assert.equal(packetReach({ ...several, notHeard: [], unknown: [] }).value, "2 of 2 gateways");
  assert.equal(packetReach({ ...one, copies: [copy(pinebrook, [])] }).sub, "Direct");
  assert.equal(packetReach({ ...one, copies: [copy(pinebrook, [], { hops: null })] }).sub, "Not repeated");
  // No copy listed says nothing of where it went; a capped packet says so.
  assert.deepEqual(packetReach({ ...one, copies: [], packet: packet({ copiesCapped: true }) }), { value: "Not known", sub: "No copy listed", chips: ["Newest copies only"] });
});

test("the gateways table: heard, listening with no copy, and not listening are three states", () => {
  const named = { id: "meshcore:a71c", name: "TEST Named Repeater" };
  const d = { packet: packet({ receivers: 2 }), copies: [copy(pinebrook, [hop("7b", 4)]), copy(eagle, [hop("7b", 4), hop("a71c", 1, named)], { late: true, timesHeard: 3, snr: -1.5, rssi: -112, heardAt: "2026-12-10T19:55:14Z" })], notHeard: [alpine], unknown: [{ id: "meshcore:0f", name: "TEST Dorrington Gtwy" }], links: [] };
  const rows = gatewayRows(d);
  assert.deepEqual(rows.map((r) => [r.name, r.state, r.status, r.tone]), [["SIERRA Pinebrook Gtwy", "heard", "Heard", "ok"], ["SIERRA Eagle Gtwy", "heard", "Heard late", "ok"], ["SIERRA Lake Alpine Gtwy", "none", "No copy", "elevated"], ["TEST Dorrington Gtwy", "off", "Not listening", "muted"]]);
  assert.deepEqual([rows[0].hops, rows[0].heard, rows[0].signal, rows[0].copies, rows[0].lastHop], ["1", "11:53:39", "12 dB · −50 dBm", "", { label: "7b", chip: "1 of 4", id: undefined }]);
  assert.deepEqual([rows[1].hops, rows[1].heard, rows[1].copies, rows[1].lastHop], ["2", "11:55:14", "3 copies", { label: "TEST Named Repeater", chip: "", id: "meshcore:a71c" }]);
  // Nothing is filled in for a gateway with no copy: not a zero, not a time.
  for (const r of rows.slice(2)) assert.deepEqual([r.hops, r.heard, r.signal, r.copies, r.lastHop], ["", "", "", "", undefined]);
  assert.equal(gatewayRows({ ...d, copies: [copy(pinebrook, [])], notHeard: [], unknown: [] })[0].hops, "Direct");
  assert.equal(gatewayRows({ ...d, copies: [copy(pinebrook, [], { hops: null })], notHeard: [], unknown: [] })[0].hops, "Not repeated");
});

test("the folded details: the packet's own facts and every hop recorded", () => {
  assert.deepEqual(packetFacts(packet()), [{ label: "Kind", value: "Channel message" }, { label: "Sent", value: "Flooded" }, { label: "Longest path", value: "3 hops" }]);
  // One copy that took the packet's most hops: the tile says it, so the details do not say it again.
  assert.deepEqual(packetFacts(packet(), [{ hops: 3 }]).map((f) => f.label), ["Kind", "Sent"]);
  assert.deepEqual(packetFacts(packet({ maxHops: null }), [{ hops: null }]).map((f) => f.label), ["Kind", "Sent"]);
  assert.equal(packetFacts(packet({ maxHops: 5 }), [{ hops: 3 }])[2].value, "5 hops", "a later repeat went further: kept");
  assert.equal(packetFacts(packet(), [{ hops: 3 }, { hops: 3 }]).length, 3);
  assert.deepEqual(packetFacts(packet({ route: "DIRECT", maxHops: null })).slice(1), [{ label: "Sent", value: "Not flooded" }, { label: "Longest path", value: "No hops" }]);
  const a = hop("7b", 4), b = hop("7b", 4), named = hop("a71c", 1, { id: "meshcore:a71c", name: "TEST Named Repeater" });
  const d = { packet: packet(), copies: [], notHeard: [], unknown: [], links: [
    { from: a, to: b, copies: 2, samePrefix: true, toReceiver: false },
    { from: named, to: { prefix: "22ab", candidates: 1, node: pinebrook }, copies: 1, samePrefix: false, toReceiver: true },
  ] };
  assert.deepEqual(linkRows(d), [{ from: "7b (1 of 4)", to: "7b (1 of 4)", copies: 2, chip: "Same prefix" }, { from: "TEST Named Repeater", to: "SIERRA Pinebrook Gtwy", copies: 1, chip: "" }]);
});

test("a packet that is gone is an ordinary answer; a failed read concludes nothing", () => {
  assert.deepEqual(packetFailure({ status: 404 }), { missing: true, title: "This packet is not on record", text: "Records are kept about 7 days." });
  assert.equal(packetFailure({ status: 400 }).missing, true);
  const failed = packetFailure(new Error("network"));
  assert.equal(failed.missing, false);
  assert.equal(failed.text, "The service did not answer.");
});

test("sentences are said once: one line under the title, one caveat, and the rest in the folded block", () => {
  assert.equal(ABOUT, "Broadcasts SIERRA's gateway radios recorded, newest first.");
  assert.equal(CAVEAT, "What the gateways heard is not everything that was sent.");
  const about = ABOUT_DATA.join(" ");
  // What the labels mean, and what is never here.
  for (const term of ["“1 of 4”", "Not listening:", "No copy:", "With one gateway listening", "Nobody verifies it", "never listed", "about 7 days"]) assert.ok(about.includes(term), term);
  assert.ok(ABOUT_DATA.length <= 5);
});

test("every name on the open packet is one bounded line, whatever the service sends", () => {
  const hostile = "\u202E" + "W".repeat(300), radio = { id: "meshcore:" + "0a".repeat(32), name: hostile, placeIds: [] };
  const sender = { id: "meshcore:" + "d4".repeat(32), name: hostile, placeIds: [] };
  const bounded = (text, what) => { assert.ok([...text].length <= 100, `${what}: ${[...text].length} characters`); assert.doesNotMatch(text, /[\u202A-\u202E\u2066-\u2069\n]/, what); };
  bounded(named(radio), "a gateway's name");
  assert.equal(named({ name: "\u200B" }), "A radio without a name");
  const advert = packet({ kind: "ADVERT", sender });
  bounded(packetTitle(advert).title, "an announcement's title");
  bounded(packetTitle(packet({ kind: "RADIO_CHECK", check: { sender } })).title, "a radio check's title");
  const path = [hop("a71c", 1, sender), hop("x".repeat(200), 3)];
  const d = { packet: advert, copies: [copy(radio, path)], notHeard: [radio], unknown: [radio], links: [{ from: path[0], to: path[1], toReceiver: false, copies: 1, samePrefix: false }] };
  bounded(packetReach(d).value, "the Reached tile");
  for (const row of gatewayRows(d)) { bounded(row.name, "a gateway row"); if (row.lastHop) bounded(row.lastHop.label, "a last hop"); }
  for (const step of pathSteps(d.copies[0], advert).steps) bounded(step.label, "a step of the path");
  assert.ok(pathSteps(d.copies[0], advert).text.length < 400);
  for (const link of linkRows(d)) { bounded(link.from, "a hop"); bounded(link.to, "a hop"); }
  bounded(hopWords(path[1]).label, "a prefix");
});

test("under a cap on copies nobody is said to have none, and no share of the gateways is given", () => {
  const a = { id: "meshcore:" + "0a".repeat(32), name: "TEST Ridge Gtwy" }, b = { id: "meshcore:" + "0b".repeat(32), name: "TEST Harbor Gtwy" }, c = { id: "meshcore:" + "0c".repeat(32), name: "TEST Summit Gtwy" };
  const d = (capped) => ({ packet: packet({ copiesCapped: capped }), copies: [copy(a, []), copy(b, [])], notHeard: [c], unknown: [], links: [] });
  assert.equal(packetReach(d(false)).value, "2 of 3 gateways");
  assert.equal(gatewayRows(d(false))[2].status, "No copy");
  const capped = packetReach(d(true));
  assert.equal(capped.value, "2 gateways");
  assert.deepEqual(capped.chips, ["Newest copies only"]);
  assert.deepEqual([gatewayRows(d(true))[2].status, gatewayRows(d(true))[2].state], ["No copy listed", "off"]);
  assert.equal(packetReach({ ...d(true), copies: [copy(a, [])] }).value, "TEST Ridge Gtwy");
});

test("the last hop is a column only when the gateways' copies came in over different ones", () => {
  const a = { id: "meshcore:" + "0a".repeat(32), name: "TEST Ridge Gtwy" }, b = { id: "meshcore:" + "0b".repeat(32), name: "TEST Harbor Gtwy" };
  const d = (copies) => ({ packet: packet(), copies, notHeard: [], unknown: [], links: [] });
  assert.equal(lastHopsDiffer(d([copy(a, [hop("e1", 2)])])), false, "one copy: the path shows it");
  assert.equal(lastHopsDiffer(d([copy(a, [hop("7f", 0), hop("e1", 2)]), copy(b, [hop("e1", 2)])])), false);
  assert.equal(lastHopsDiffer(d([copy(a, [hop("e1", 2)]), copy(b, [hop("7f", 0)])])), true);
  assert.equal(lastHopsDiffer(d([copy(a, [hop("e1", 2)]), copy(b, [])])), true, "one came direct");
});
