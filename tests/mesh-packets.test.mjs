import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT, PACKET_KINDS, copyView, hopSpread, hopSummary, hopWords, hopsText, isPacketHash, kindWords, lastHops, linkRows, listCount, listEmpty, listEnd, mostHopsText, outOf, packetAnswer, packetClock, packetDay,
  packetFailure, packetKey, packetRow, prefixKey, reporting, sharedStart, showHeardBy, signalText, STREAM_STALE_MS,
} from "../src/lib/mesh-packets.ts";

const now = Date.parse("2026-12-10T20:35:00Z");
const pinebrook = { id: "meshcore:22ab", name: "SIERRA Pinebrook Gtwy" }, eagle = { id: "meshcore:0b0b", name: "SIERRA Eagle Gtwy" }, alpine = { id: "meshcore:1312", name: "SIERRA Lake Alpine Gtwy" };
const packet = (over = {}) => ({ hash: "33a3b8e10c53b900", firstHeardAt: "2026-12-10T19:53:39.039Z", kind: "CHANNEL_TEXT", route: "FLOOD", receivers: 1, maxHops: 3, check: null, copiesCapped: false, ...over });
const hop = (prefix, candidates, node = null) => ({ prefix, candidates, node });
const copy = (radio, path, over = {}) => ({ radio, heardAt: "2026-12-10T19:53:39.039Z", hops: path.length, path, snr: 12, rssi: -50, late: false, timesHeard: 1, ...over });
const delivery = (over = {}) => ({ state: "ready", value: { stream: { lastReceivedAt: "2026-12-10T20:33:30Z", rolledUpThrough: "2026-12-10T20:00:00Z" }, receivers: [{ ...pinebrook, lastHeardHour: "2026-12-10T19:00:00Z" }], ...over } });
const words = (answer) => [answer.title, ...answer.lines].join(" ");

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

test("what a row is and what is absent is said in one statement", () => {
  assert.match(ABOUT, /A message on a public channel is shown with its text and the name its sender typed, which nobody verifies\./);
  assert.match(ABOUT, /No other packet has content here, and a sender is never guessed\./);
  assert.match(ABOUT, /Messages addressed to one node \(direct messages and their replies\) are not listed at all\./);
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
  const answer = packetAnswer({ packet: p, copies: [copy(pinebrook, [hop("7b", 4), hop("cb", 5)], { timesHeard: 2 })], notHeard: [], unknown: [], links: [] });
  assert.equal(packetRow(p).hops, "up to 3");
  assert.equal(answer.title, "It reached SIERRA Pinebrook Gtwy after 2 hops");
  assert.match(answer.lines.join(" "), /A later copy of the same packet came by a longer way: 3 hops\./);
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
  assert.equal(some.sub, "The most hops any copy of a packet took, over the 3 listed: 4 to 35. A hop is one repeater passing a packet on");
  assert.equal(some.line, "Longest recorded path: typically 8 hops (4 to 35 in the 3 listed).");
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
  assert.match(r.warning, /^No gateway radio has sent a record since Dec 10, 12:14 PT\. .*does not mean the mesh was quiet\.$/);
  const silent = reporting(delivery({ stream: { lastReceivedAt: null, rolledUpThrough: null } }), now);
  assert.deepEqual([silent.state, silent.value], ["silent", "None"]);
  assert.match(silent.warning, /that does not mean it was not sent/);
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
  assert.equal(listEnd(listed()), "That is every packet recorded since Dec 3, 12:00 PT. Older ones have been removed from the record.");
  // The same list out of an answer that only read the last day says a day, not a week.
  assert.equal(listCount(listed({ from: dayAgo })), "2 packets: every one recorded since Dec 9, 12:35 PT");
  assert.equal(listEnd(listed({ from: dayAgo })), "That is every packet recorded since Dec 9, 12:35 PT. Older ones have been removed from the record.");
  // Older pages unread: no "every", no end.
  assert.equal(listCount(listed({ more: true })), "The 2 newest packets; the record goes back to Dec 3, 12:00 PT");
  assert.equal(listEnd(listed({ more: true })), "");
  // No answered start: nothing is called complete.
  assert.equal(listCount(listed({ from: null })), "2 packets");
  assert.equal(listEnd(listed({ from: null })), "");
  assert.equal(listCount(listed({ kind: "ADVERT" })), "2 node announcements: every one recorded since Dec 3, 12:00 PT");
  assert.equal(listCount(listed({ packets: [packet()], kind: "CHANNEL_DATA" })), "1 channel data packet: every one recorded since Dec 3, 12:00 PT");
  assert.equal(listEnd(listed({ kind: "RADIO_CHECK" })), "That is every radio check recorded since Dec 3, 12:00 PT. Older ones have been removed from the record.");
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
    assert.match(listEmpty(s).text, /Older packets have not been looked at, so this is not “none on record”\./);
  }
  assert.equal(listCount(listed({ packets: [], more: true, kind: "RADIO_CHECK" })), "No radio checks in the part of the record read so far; older packets have not been read.");
});

test("an empty list read to its end concludes only for the window read, and only while records were arriving", () => {
  const empty = listed({ packets: [] });
  assert.equal(listEmpty(empty).text, "The gateway radios recorded none since Dec 3, 12:00 PT. That is what they heard, not everything that was sent.");
  assert.match(listEmpty({ ...empty, from: dayAgo }).text, /^The gateway radios recorded none since Dec 9, 12:35 PT\./);
  assert.match(listEmpty({ ...empty, from: null }).text, /nothing is concluded/);
  for (const stream of ["behind", "silent"]) assert.equal(listEmpty({ ...empty, stream }).text, "The gateway radios' record is not current, so an empty list here does not mean nothing was sent.", stream);
  assert.match(listEmpty({ ...empty, stream: "unknown" }).text, /could not be checked, so an empty list here does not mean nothing was sent/);
  // Still reading which radios report: neither a conclusion nor a claim that the check failed.
  assert.equal(listEmpty({ ...empty, stream: "loading" }).text, "Checking whether the gateway radios' record is current…");
  const checks = listEmpty({ ...empty, kind: "RADIO_CHECK" });
  assert.equal(checks.title, "No radio checks on record");
  assert.match(checks.text, /^None was recorded since Dec 3, 12:00 PT\..*until SIERRA turns them on\.$/);
});

test("a repeater is its prefix and how many nodes share it; it is named only when the API names it", () => {
  assert.deepEqual(hopWords(hop("7b", 4)), { label: "7b", note: "1 of 4", named: false, text: "one of 4 nodes with prefix 7b" });
  assert.equal(hopWords(hop("7b", 1)).named, false, "one candidate for a short prefix is still not a name");
  assert.match(hopWords(hop("7b", 1)).text, /does not name it/);
  assert.match(hopWords(hop("7b", 0)).text, /matches no node on record/);
  // A name is the service's inference, and is worded as one.
  assert.deepEqual(hopWords(hop("7b4c", 1, { id: "meshcore:7b4c", name: "SIERRA Eagle HQ" })), { label: "SIERRA Eagle HQ", note: "only node with 7b4c", named: true, text: "SIERRA Eagle HQ (the only node on record with prefix 7b4c)" });
  // A node on a hop several candidates share would be a guess: the prefix stands.
  assert.equal(hopWords(hop("7b", 3, { id: "x", name: "Should not show" })).label, "7b");
});

test("a copy's path runs from a sender that is not known, through each repeater, to the radio", () => {
  const view = copyView(copy(pinebrook, [hop("7b", 4), hop("11", 4), hop("cb", 5)], { timesHeard: 2 }), packet());
  assert.deepEqual(view.steps.map((s) => [s.role, s.label, s.note]), [
    ["sender", "Sender", "not known"], ["repeater", "7b", "1 of 4"], ["repeater", "11", "1 of 4"], ["repeater", "cb", "1 of 5"], ["receiver", "SIERRA Pinebrook Gtwy", "heard it"]]);
  assert.equal(view.sentence, "From a sender that is not known, through 3 repeaters (one of 4 nodes with prefix 7b, then one of 4 nodes with prefix 11, then one of 5 nodes with prefix cb), to SIERRA Pinebrook Gtwy.");
  assert.equal(view.hops, "3 hops");
  assert.equal(view.heard, "11:53:39 PT");
  assert.equal(view.signal, "SNR 12 dB · RSSI −50 dBm");
  assert.match(view.notes[0], /recorded the packet 2 times.*first copy's/);
});

test("no hops is heard straight from the sender; not flooded has no hops to count; late still counts", () => {
  assert.match(copyView(copy(pinebrook, []), packet()).sentence, /heard by SIERRA Pinebrook Gtwy directly, with no repeater between\.$/);
  assert.equal(copyView(copy(pinebrook, []), packet()).hops, "None: heard straight from the sender");
  const notFlooded = copyView(copy(pinebrook, [], { hops: null }), packet({ route: "NOT_FLOODED", maxHops: null }));
  assert.match(notFlooded.sentence, /without being repeated\.$/);
  const late = copyView(copy(eagle, [hop("aa", 2)], { late: true, heardAt: "2026-12-10T19:55:09.039Z" }), packet());
  assert.match(late.notes[0], /^Arrived late: 90 seconds after the first radio heard it\. Late still counts as received\.$/);
});

test("a radio check is the one packet whose sender is named", () => {
  const check = packet({ kind: "RADIO_CHECK", check: { id: "c1", sender: eagle, sentAt: "2026-12-10T19:53:38Z" } });
  const view = copyView(copy(pinebrook, [hop("7b", 4)]), check);
  assert.deepEqual([view.steps[0].label, view.steps[0].known], ["SIERRA Eagle Gtwy", true]);
  assert.match(view.sentence, /^Sent by SIERRA Eagle Gtwy, through 1 repeater/);
  // A channel message never borrows a name, whatever the answer carries.
  assert.equal(copyView(copy(pinebrook, []), packet({ check: { id: "c1", sender: eagle, sentAt: "" } })).steps[0].known, false);
});

test("'1 of N' is explained with a box the packet has, and not at all when it has none", () => {
  const base = { packet: packet(), notHeard: [], unknown: [], links: [] };
  assert.match(prefixKey({ ...base, copies: [copy(pinebrook, [hop("ab07", 1, { id: "x", name: "SIERRA Camp Connell" }), hop("be", 6)])] }), /“1 of 6” under be means 6 nodes on record share those characters/);
  assert.equal(prefixKey({ ...base, copies: [copy(pinebrook, [hop("ab07", 1, { id: "x", name: "SIERRA Camp Connell" })])] }), "");
  assert.equal(prefixKey({ ...base, copies: [copy(pinebrook, [hop("7b", 0), hop("7c", 1)])] }), "", "'not known' and '1 known' are not '1 of N'");
  assert.equal(prefixKey({ ...base, copies: [copy(pinebrook, [])] }), "");
});

test("signal is the last hop's, with a true minus sign", () => {
  assert.equal(signalText({ snr: -7.26, rssi: -112 }), "SNR −7.3 dB · RSSI −112 dBm");
});

test("one radio listening: how far it went is the way to that radio, and nothing about coverage", () => {
  const d = { packet: packet({ maxHops: 3 }), copies: [copy(pinebrook, [hop("7b", 4), hop("11", 4), hop("cb", 5)])], notHeard: [], unknown: [], links: [] };
  const a = packetAnswer(d);
  assert.equal(a.title, "It reached SIERRA Pinebrook Gtwy after 3 hops");
  assert.deepEqual(a.lines, ["One gateway radio was listening, so this is the way the packet came to that radio. It says nothing about where else the packet was or was not received."]);
  assert.ok(!/every|all radios|coverage|missed/i.test(words(a)));
});

test("the longest recorded path can exceed the first copy's: it is a repeat, and said as one", () => {
  const d = { packet: packet({ maxHops: 5 }), copies: [copy(pinebrook, [hop("7b", 4), hop("11", 4), hop("cb", 5)], { timesHeard: 2 })], notHeard: [], unknown: [], links: [] };
  assert.match(words(packetAnswer(d)), /A later copy of the same packet came by a longer way: 5 hops\. The hops above are each radio's first copy\./);
  assert.equal(packetAnswer(d).title, "It reached SIERRA Pinebrook Gtwy after 3 hops", "the headline is the copy that is shown");
});

test("several radios: who heard it, who was listening and did not, and who is unknown, kept apart", () => {
  const d = { packet: packet({ receivers: 2, maxHops: 6 }), copies: [copy(pinebrook, [hop("7b", 4), hop("cb", 5)]), copy(eagle, [hop("7b", 4), hop("11", 4), hop("a4", 5), hop("30", 7), hop("e1", 8), hop("c0", 9)])], notHeard: [alpine], unknown: [{ id: "meshcore:9f", name: "SIERRA Dorrington Gtwy" }], links: [] };
  const a = packetAnswer(d);
  assert.equal(a.title, "2 radios heard it, after 2 to 6 hops");
  assert.equal(a.lines[0], "1 radio was listening and did not hear it: SIERRA Lake Alpine Gtwy.");
  assert.equal(a.lines[1], "1 radio cannot be spoken for (not listening then, or with a gap in its record): SIERRA Dorrington Gtwy. That is unknown, not missed.");
  assert.ok(!/Dorrington[^.]*did not hear/.test(words(a)), "an unknown radio is never a miss");
  // Everyone listening heard it.
  const all = packetAnswer({ ...d, notHeard: [], unknown: [] });
  assert.deepEqual(all.lines, ["Every one of the 2 radios listening at the time heard it."]);
  assert.equal(packetAnswer({ ...d, copies: [copy(pinebrook, [hop("7b", 4)]), copy(eagle, [hop("11", 4)])] }).title, "2 radios heard it, each after 1 hop");
  // One copy repeated, one not flooded: "each after" would be false of the second.
  const mixed = packetAnswer({ ...d, notHeard: [], unknown: [], copies: [copy(pinebrook, [hop("7b", 4), hop("cb", 5)]), copy(eagle, [], { hops: null })] });
  assert.equal(mixed.title, "2 radios heard it");
  assert.equal(mixed.lines[0], "1 copy came through 2 hops; 1 copy had not been repeated.");
});

test("a direct or unrepeated copy, a capped packet and no copies each have their own words", () => {
  const base = { notHeard: [], unknown: [], links: [] };
  assert.equal(packetAnswer({ ...base, packet: packet({ maxHops: 0 }), copies: [copy(pinebrook, [])] }).title, "SIERRA Pinebrook Gtwy heard it directly, with no repeater between");
  assert.equal(packetAnswer({ ...base, packet: packet({ maxHops: null, route: "NOT_FLOODED" }), copies: [copy(pinebrook, [], { hops: null })] }).title, "SIERRA Pinebrook Gtwy heard it without it being repeated");
  assert.equal(packetAnswer({ ...base, packet: packet(), copies: [] }).title, "No radio's record of this packet is listed");
  assert.match(words(packetAnswer({ ...base, packet: packet({ copiesCapped: true }), copies: [copy(pinebrook, [hop("7b", 4)])] })), /newest only/);
});

test("the last hops are the repeaters a gateway heard directly; every hop is listed with what it is", () => {
  const receiver = { prefix: "", candidates: 1, node: pinebrook };
  const d = { packet: packet(), copies: [copy(pinebrook, [hop("30", 7), hop("cb", 5)], { timesHeard: 2 })], notHeard: [], unknown: [], links: [
    { from: hop("30", 7), to: hop("cb", 5), copies: 1, samePrefix: false, toReceiver: false },
    { from: hop("30", 7), to: hop("e1", 8), copies: 1, samePrefix: false, toReceiver: false },
    { from: hop("c0", 9), to: hop("c0", 9), copies: 1, samePrefix: true, toReceiver: false },
    { from: hop("cb", 5), to: receiver, copies: 1, samePrefix: false, toReceiver: true },
    { from: hop("e1", 8), to: receiver, copies: 2, samePrefix: false, toReceiver: true },
  ] };
  assert.deepEqual(lastHops(d), [{ radio: "SIERRA Pinebrook Gtwy", from: [{ text: "one of 5 nodes with prefix cb", copies: 1 }, { text: "one of 8 nodes with prefix e1", copies: 2 }] }]);
  const rows = linkRows(d);
  assert.deepEqual([rows[0].from, rows[0].to, rows[0].note], ["30 (1 of 7)", "cb (1 of 5)", ""]);
  assert.match(rows[2].note, /cannot be told apart/);
  assert.deepEqual([rows[3].to, rows[3].note], ["SIERRA Pinebrook Gtwy", "Last hop, into the gateway radio"]);
  assert.deepEqual(lastHops({ ...d, links: [] }), []);
});

test("what several paths share is said as prefixes, not as the same repeaters", () => {
  const base = { packet: packet(), notHeard: [], unknown: [], links: [] };
  assert.equal(sharedStart({ ...base, copies: [copy(pinebrook, [hop("7b", 4), hop("11", 4), hop("cb", 5)]), copy(eagle, [hop("7b", 4), hop("11", 4), hop("e1", 8), hop("c0", 9)])] }), "Both paths start with the same 2 repeater prefixes (7b, 11), then part.");
  assert.equal(sharedStart({ ...base, copies: [copy(pinebrook, [hop("7b", 4)]), copy(eagle, [hop("11", 4)])] }), "Both paths start at different repeater prefixes: the packet left its sender by more than one way.");
  assert.equal(sharedStart({ ...base, copies: [copy(pinebrook, [hop("7b", 4)]), copy(eagle, [hop("7b", 4)]), copy(alpine, [hop("7b", 4)])] }), "All 3 paths start with the same 1 repeater prefix (7b): by the prefixes, the same way throughout.");
  assert.match(sharedStart({ ...base, copies: [copy(pinebrook, []), copy(eagle, [hop("7b", 4)])] }), /straight from the sender/);
  assert.equal(sharedStart({ ...base, copies: [copy(pinebrook, [hop("7b", 4)])] }), "", "one radio: nothing to compare");
});

test("a packet that is gone is an ordinary answer; a failed read concludes nothing", () => {
  const gone = packetFailure({ status: 404 });
  assert.ok(gone.missing);
  assert.match(gone.text, /about 7 days.*addressed to one node/);
  const failed = packetFailure(new Error("network"));
  assert.ok(!failed.missing);
  assert.match(failed.text, /Nothing here says the packet was or was not heard/);
});
