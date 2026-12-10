import { test } from "node:test";
import assert from "node:assert/strict";
import {
  copyView, hopSpread, hopWords, hopsText, isPacketHash, kindWords, lastHops, linkRows, listCount, listEmpty, outOf, packetAnswer, packetClock, packetDay,
  packetFailure, packetKey, packetRow, packetTitle, reporting, sharedStart, showHeardBy, signalText, STREAM_STALE_MS,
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
  assert.match(kindWords("CHANNEL_TEXT").gloss, /not stored/);
  assert.equal(kindWords("SOMETHING_NEW").label, "Broadcast packet");
  assert.equal(packetTitle(packet()), "Channel message, first heard 11:53:39 PT");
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

test("a row says time, kind and hops; with one radio reporting it does not count radios out of one", () => {
  const row = packetRow(packet({ maxHops: 35 }));
  assert.deepEqual([row.time, row.kind, row.hops, row.heard], ["11:53:39", "Channel message", "35 hops", "1 radio"]);
  assert.equal(packetRow(packet({ maxHops: 0 })).hops, "Direct");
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

test("one radio reporting: it is named", () => {
  const r = reporting(delivery(), now);
  assert.deepEqual([r.state, r.value, r.sub, r.warning], ["current", "1", "SIERRA Pinebrook Gtwy", ""]);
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
  assert.match(r.warning, /^No gateway radio has sent a record since Dec 10, 12:14 PT\. .*does not mean the mesh was quiet\.$/);
  const silent = reporting(delivery({ stream: { lastReceivedAt: null, rolledUpThrough: null } }), now);
  assert.deepEqual([silent.state, silent.value], ["silent", "None"]);
  assert.match(silent.warning, /that does not mean it was not sent/);
});

test("which radios are reporting is unknown when it could not be read, not none", () => {
  assert.deepEqual([reporting({ state: "failed" }, now).state, reporting({ state: "failed" }, now).value], ["unknown", "Not known"]);
  assert.equal(reporting({ state: "loading" }, now).value, "…");
});

test("the count line says what is shown and that older packets remain", () => {
  const base = { loading: false, failed: false, packets: [packet(), packet({ hash: "15117f97ef3c6427" })], more: true, kind: "", keptSince: "2026-12-03T20:00:00Z", stream: "current" };
  assert.equal(listCount(base), "The 2 newest packets; the record goes back to Dec 3, 12:00 PT");
  assert.equal(listCount({ ...base, more: false, kind: "ADVERT" }), "2 node announcements: all on record (the record goes back to Dec 3, 12:00 PT)");
  assert.equal(listCount({ ...base, more: false, packets: [packet()], kind: "CHANNEL_TEXT" }), "1 channel message: all on record (the record goes back to Dec 3, 12:00 PT)");
  assert.equal(listCount({ ...base, packets: [], loading: true }), "Reading the packet record…");
  assert.equal(listCount({ ...base, packets: [], failed: true }), "The packet record could not be read.");
  assert.equal(listCount({ ...base, packets: [] }), "No packets in the part of the record read so far.");
});

test("an empty list concludes nothing unless records were arriving", () => {
  const base = { loading: false, failed: false, packets: [], more: false, kind: "", keptSince: "2026-12-03T20:00:00Z", stream: "current" };
  assert.match(listEmpty(base).text, /^The gateway radios recorded none since Dec 3, 12:00 PT\. That is what they heard, not everything that was sent\.$/);
  for (const stream of ["behind", "silent", "unknown", "loading"]) assert.match(listEmpty({ ...base, stream }).text, /does not mean nothing was sent/, stream);
  const checks = listEmpty({ ...base, kind: "RADIO_CHECK" });
  assert.equal(checks.title, "No radio checks on record");
  assert.match(checks.text, /until SIERRA turns them on/);
});

test("before anything has been removed the record's reach is said as about a week", () => {
  assert.equal(listCount({ loading: false, failed: false, packets: [packet()], more: true, kind: "", keptSince: null, stream: "current" }), "The newest packet; the record goes back about 7 days");
});

test("a repeater is its prefix and how many nodes share it; it is named only when the API names it", () => {
  assert.deepEqual(hopWords(hop("7b", 4)), { label: "7b", note: "1 of 4", named: false, text: "one of 4 nodes with prefix 7b" });
  assert.equal(hopWords(hop("7b", 1)).named, false, "one candidate for a short prefix is still not a name");
  assert.match(hopWords(hop("7b", 1)).text, /does not name it/);
  assert.match(hopWords(hop("7b", 0)).text, /matches no node on record/);
  assert.deepEqual(hopWords(hop("7b4c", 1, { id: "meshcore:7b4c", name: "SIERRA Eagle HQ" })), { label: "SIERRA Eagle HQ", note: "prefix 7b4c", named: true, text: "SIERRA Eagle HQ (by its prefix 7b4c)" });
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
