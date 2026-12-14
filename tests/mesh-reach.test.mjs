import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT, INFERENCE, NONE_REPORTING, announcedStat, zeroUnknown, advertWindowText, announcedSub, RETRY_DEFAULT_S, RETRY_MAX_S, RETRY_MIN_S, RETRY_TRIES, absentGateways, answerWords, drawnText, fewestHops, heardFromView, heardStats, heardSummary, hopsRange, mapFeatures, namesNode, nodeKey, placeIndex,
  unplaced, reachCount, reachOfView, reachRows, readWithRetry, retryDelayMs, signalText, windowText,
} from "../src/lib/mesh-reach.ts";

// Every name, key and position here is invented.
const id = (byte) => "meshcore:" + byte.repeat(32);
const ridge = { id: id("0a"), name: "TEST Ridge Gtwy" }, harbor = { id: id("0b"), name: "TEST Harbor Gtwy" };
const alder = { id: id("a1"), name: "TEST Alder Rptr" }, birch = { id: id("b2"), name: "TEST Birch Rptr" }, cedar = { id: id("c3"), name: "TEST Cedar Rptr" };
const event = (node, lat, lng) => ({ id: node.id, headline: node.name, mesh: { name: node.name }, geometry: lat === undefined ? null : { centroid: { lat, lng } } });
const places = placeIndex([event(ridge, 38.2, -120.4), event(harbor), event(alder, 38.3, -120.3), event(birch, 38.25, -120.2), event(cedar)]);
const row = (over = {}) => ({ prefix: "a1a1", candidates: 1, fromSender: false, node: null, packets: 10, copies: 12, snrMedian: 9.25, rssiMedian: -80, lastHeardAt: "2026-12-11T03:58:00Z", ...over });
const win = { from: "2026-12-10T04:00:00Z", to: "2026-12-11T04:00:00Z", windowShortened: false, keptSince: "2026-12-04T03:00:00Z" };
const heardFrom = (radios) => ({ ...win, radios });
const radio = (r, rows, over = {}) => ({ radio: r, packets: rows.reduce((n, x) => n + x.packets, 0), copies: rows.reduce((n, x) => n + x.copies, 0), rows: rows.length, truncated: false, heardFrom: rows, ...over });
const busy = (retryAfter) => Object.assign(new Error("busy"), { status: 503, codeName: "UNAVAILABLE", retryAfter });

test("the wait a busy answer asks for: its seconds when it gives a usable number, else five, never longer than the cap", () => {
  assert.equal(retryDelayMs(busy("5")), 5000);
  // "0" is not "at once": four tries back to back are a burst at a service that said it is busy.
  assert.equal(retryDelayMs(busy("0")), RETRY_MIN_S * 1000);
  assert.equal(retryDelayMs(busy("0.2")), 1000);
  assert.equal(retryDelayMs(busy("2.5")), 2500);
  // No header is not zero, and a date is not a number.
  assert.equal(retryDelayMs(busy(null)), RETRY_DEFAULT_S * 1000);
  assert.equal(retryDelayMs(busy("")), RETRY_DEFAULT_S * 1000);
  assert.equal(retryDelayMs(busy("Fri, 11 Dec 2026 05:00:00 GMT")), RETRY_DEFAULT_S * 1000);
  assert.equal(retryDelayMs(busy("-3")), RETRY_DEFAULT_S * 1000);
  assert.equal(retryDelayMs(busy("Infinity")), RETRY_DEFAULT_S * 1000);
  assert.equal(retryDelayMs(busy("3600")), RETRY_MAX_S * 1000);
  // Anything but a 503 is not "ask again".
  assert.equal(retryDelayMs(Object.assign(new Error("gone"), { status: 404, retryAfter: "5" })), undefined);
  assert.equal(retryDelayMs(new Error("network")), undefined);
  assert.equal(retryDelayMs(null), undefined);
});

test("a busy service is asked again a bounded number of times, then said to be busy; another failure is not retried", async () => {
  const slept = [], waits = [];
  const options = { sleep: async (ms) => { slept.push(ms); }, onWait: (w) => waits.push(w) };
  // Busy twice, then an answer.
  let calls = 0;
  const third = await readWithRetry(async () => { if (++calls < 3) throw busy(calls === 1 ? "2" : null); return "answer"; }, options);
  assert.deepEqual(third, { state: "ready", value: "answer" });
  assert.deepEqual(slept, [2000, 5000]);
  assert.deepEqual(waits, [{ seconds: 2, attempt: 1, of: RETRY_TRIES }, { seconds: 5, attempt: 2, of: RETRY_TRIES }]);
  // Busy every time: RETRY_TRIES reads, a wait between each, and no wait after the last.
  calls = 0; slept.length = 0;
  assert.deepEqual(await readWithRetry(async () => { calls++; throw busy("1"); }, options), { state: "busy" });
  assert.equal(calls, RETRY_TRIES);
  assert.equal(slept.length, RETRY_TRIES - 1);
  // A failure that is not "busy" is final at once.
  calls = 0; slept.length = 0;
  assert.deepEqual(await readWithRetry(async () => { calls++; throw new Error("network"); }, options), { state: "failed" });
  assert.deepEqual([calls, slept.length], [1, 0]);
  // A page that was left stops asking.
  calls = 0;
  let left = false;
  assert.deepEqual(await readWithRetry(async () => { calls++; throw busy("1"); }, { sleep: async () => { left = true; }, aborted: () => left }), { state: "failed" });
  assert.equal(calls, 1);
});

test("waiting, busy and failed are said as that, never as an empty answer", () => {
  assert.equal(answerWords({ state: "ready", value: {} }, "who each gateway hears"), undefined);
  assert.deepEqual(answerWords({ state: "loading" }, "who each gateway hears"), { retry: false, text: "Reading who each gateway hears…" });
  assert.equal(answerWords({ state: "loading", waiting: { seconds: 5, attempt: 1, of: 4 } }, "who each gateway hears").text, "The service is busy. Asking again for who each gateway hears in 5 seconds (try 2 of 4).");
  const refused = answerWords({ state: "busy" }, "who each gateway hears");
  assert.equal(refused.retry, true);
  assert.match(refused.text, /^The service is busy and did not answer after 4 tries\. Who each gateway hears was not read: nothing here means “none”\.$/);
  assert.deepEqual(answerWords({ state: "failed" }, "this node's reach"), { retry: true, text: "This node's reach could not be read. Nothing here means “none”." });
});

test("the window is said as answered: whole hours, and shortened when the service shortened it", () => {
  assert.equal(windowText(win), "Dec 9, 20:00 to Dec 10, 20:00 PT (24 whole hours). The hour in progress is not counted.");
  assert.equal(windowText({ ...win, from: "2026-12-11T01:00:00Z" }), "Dec 10, 17:00 to 20:00 PT (3 whole hours). The hour in progress is not counted.");
  assert.match(windowText({ ...win, from: "2026-12-10T22:00:00Z", windowShortened: true }), /^Dec 10, 14:00 to 20:00 PT \(6 whole hours\)\. The service read fewer hours than asked .+ the figures are for these hours only\.$/);
  assert.equal(windowText({ ...win, from: win.to }), "No whole hour of the record is covered yet.");
  assert.equal(windowText({ from: "", to: "" }), "The service did not say which hours it read.");
});

test("a node is placed only where the events list gives it a position", () => {
  assert.deepEqual(places.get(ridge.id), { name: "TEST Ridge Gtwy", at: [-120.4, 38.2] });
  assert.deepEqual(places.get(harbor.id), { name: "TEST Harbor Gtwy", at: undefined });
  // 0,0 and out-of-range values are no position; ids match whatever their case.
  const odd = placeIndex([event({ id: "MESHCORE:" + "AB".repeat(32), name: "x" }, 0, 0), event({ id: id("cd"), name: "y" }, 95, 10)]);
  assert.equal(odd.get(id("ab")).at, undefined);
  assert.equal(odd.get(id("cd")).at, undefined);
  assert.equal(nodeKey("meshcore:" + "AB".repeat(32)), "ab".repeat(32));
});

test("a gateway's rows: named nodes are added up, prefixes stay prefixes, and copies with no repeater are the sender's", () => {
  const view = heardFromView(heardFrom([radio(ridge, [
    row({ prefix: "a1a1", node: alder, packets: 700, copies: 1200, snrMedian: 11.75, rssiMedian: -39 }),
    row({ prefix: "a1a1a1", node: alder, packets: 40, copies: 41, snrMedian: 3, rssiMedian: -99, lastHeardAt: "2026-12-11T03:59:00Z" }),
    row({ prefix: "b2b2", node: birch, packets: 100, copies: 100, snrMedian: 4.5 }),
    row({ prefix: "c3c3", node: cedar, packets: 9, copies: 9, snrMedian: -2 }),
    row({ prefix: "e1", candidates: 4, packets: 300, copies: 310 }),
    row({ prefix: "f0", candidates: 1, packets: 20, copies: 20 }),
    row({ prefix: "9d9d", candidates: 1, packets: 6, copies: 6 }),
    row({ prefix: "77", candidates: 0, packets: 5, copies: 5 }),
    row({ prefix: "", candidates: 0, fromSender: true, packets: 31, copies: 31 }),
  ])]), places);
  const g = view[0];
  assert.deepEqual([g.name, g.at, g.packets], ["TEST Ridge Gtwy", [-120.4, 38.2], 1211]);
  // The same repeater under two prefixes is one node; its signal is the busier row's median, never a mix.
  assert.deepEqual(g.nodes.map((n) => [n.name, n.packets, n.copies, n.prefixes, n.signal, n.strength]), [
    ["TEST Alder Rptr", 740, 1241, ["a1a1", "a1a1a1"], "SNR 11.8 dB · RSSI −39 dBm", "strong"],
    ["TEST Birch Rptr", 100, 100, ["b2b2"], "SNR 4.5 dB · RSSI −80 dBm", "fair"],
    ["TEST Cedar Rptr", 9, 9, ["c3c3"], "SNR −2 dB · RSSI −80 dBm", "weak"],
  ]);
  assert.equal(g.nodes[0].lastHeardAt, Date.parse("2026-12-11T03:59:00Z"));
  // A prefix is never given a node's name, however few nodes carry it.
  assert.deepEqual(g.prefixes.map((p) => [p.prefix, p.packets, p.text]), [
    ["e1", 300, "one of 4 nodes whose key starts e1"],
    ["f0", 20, "one known node's key starts f0, but one byte does not name it"],
    ["9d9d", 6, "one known node's key starts 9d9d; the service does not name it"],
    ["77", 5, "no node on record has a key starting 77"],
  ]);
  assert.deepEqual(g.fromSender, { packets: 31, copies: 31 });
  assert.deepEqual(g.notes, ["1 node it hears is not drawn: shares no position."]);
  assert.deepEqual(heardSummary(view), { gateways: 1, nodes: 3, prefixes: 4, drawn: 2 });
  assert.equal(signalText(NaN, NaN), "");
});

test("only a named node with a position is drawn, from a gateway with a position; everything else is listed", () => {
  const view = heardFromView(heardFrom([
    radio(ridge, [row({ node: alder, packets: 700 }), row({ prefix: "c3c3", node: cedar, packets: 9 }), row({ prefix: "e1", candidates: 4, packets: 300 })]),
    radio(harbor, [row({ prefix: "b2b2", node: birch, packets: 50 })], { truncated: true }),
  ]), places);
  assert.deepEqual(view[1].notes, ["This gateway shares no position, so nothing it hears is drawn on the map.", "The service lists a gateway's 50 busiest rows; this one has more."]);
  const features = mapFeatures(view, [{ id: birch.id, name: birch.name }, { id: cedar.id, name: cedar.name }, { id: id("ee"), name: "TEST Expired Node" }], places);
  const kinds = features.map((f) => [f.properties.kind, f.properties.label]);
  assert.deepEqual(kinds, [
    ["hears", "TEST Ridge Gtwy hears TEST Alder Rptr"],
    ["gateway", "TEST Ridge Gtwy"],
    ["node", "TEST Alder Rptr"],
    // Birch is heard by the gateway with no position: no line, but it has announced and has a position, so it can be chosen.
    ["node", "TEST Birch Rptr"],
  ]);
  // No feature for a prefix, a node without a position, a node the events list does not hold, or the unplaced gateway.
  const text = JSON.stringify(features);
  for (const absent of ["e1", "TEST Cedar Rptr", "TEST Expired Node", "TEST Harbor Gtwy"]) assert.ok(!text.includes(`"${absent}`), absent);
  const line = features[0];
  assert.deepEqual(line.geometry.coordinates, [[-120.3, 38.3], [-120.4, 38.2]]);
  assert.equal(line.properties.tone, "pine");
  assert.equal(features[3].properties.tone, "muted");
  assert.equal(heardSummary(view).drawn, 1);
  // Where the nodes are could not be read: nothing is drawn, and the lists are whole.
  const nowhere = heardFromView(heardFrom([radio(ridge, [row({ node: alder, packets: 700 })])]), new Map());
  assert.deepEqual(mapFeatures(nowhere, [{ id: birch.id, name: birch.name }], new Map()), []);
  assert.equal(nowhere[0].nodes.length, 1);
});

test("gateways that are not in the answer: recorded nothing, or unknown, never 'hears nobody'", () => {
  const view = heardFromView(heardFrom([radio(ridge, [row({ node: alder })])]), places);
  const listed = [ridge, harbor, { id: id("0c"), name: "TEST Summit Gtwy" }];
  const absent = absentGateways(view, listed, [ridge.id, harbor.id]);
  assert.deepEqual(absent.map((a) => a.name), ["TEST Harbor Gtwy", "TEST Summit Gtwy"]);
  assert.match(absent[0].text, /^Recorded nothing .+ That is not “hears nobody”\.$/);
  assert.equal(absent[1].text, "Not reporting, so what it hears is unknown. That is not “hears nobody”.");
  // When which gateways are reporting is itself not known, neither is said.
  assert.equal(absentGateways(view, listed, undefined)[0].text, "Not in this answer. Whether it was listening is not known.");
  assert.deepEqual(absentGateways(view, [ridge], [ridge.id]), []);
});

test("hops: not recorded is not zero, and zero is heard directly", () => {
  assert.equal(fewestHops(null), "not recorded");
  assert.equal(fewestHops(0), "direct");
  assert.equal(fewestHops(1), "1 hop");
  assert.equal(hopsRange(null, null, null), "hops not recorded");
  assert.equal(hopsRange(0, 0, 0), "heard directly");
  assert.equal(hopsRange(3, 3, 3), "through 3 repeaters");
  assert.equal(hopsRange(1, 1, 1), "through 1 repeater");
  assert.equal(hopsRange(2, 3, 5), "through 2 to 5 repeaters, typically 3");
  assert.equal(hopsRange(0, 1, 4), "directly, and through up to 4 repeaters, typically 1");
  assert.equal(hopsRange(2, null, 5), "through 2 to 5 repeaters");
});

test("the announced nodes: how many gateways out of those asked, and a node that cannot be placed is still listed", () => {
  const answer = { ...win, radiosAsked: 2, totalNodes: 3, truncated: false, nodes: [
    { node: alder, radios: 2, adverts: 12, hopsMin: 0, lastHeardAt: "2026-12-11T03:50:00Z" },
    { node: cedar, radios: 1, adverts: 3, hopsMin: null, lastHeardAt: "2026-12-11T02:50:00Z" },
    { node: { id: id("ee"), name: "" }, radios: 1, adverts: 1, hopsMin: 4, lastHeardAt: "2026-12-11T01:50:00Z" },
  ] };
  assert.deepEqual(reachRows(answer, places).map((r) => [r.name, r.gateways, r.adverts, r.hops, r.placed]), [
    ["TEST Alder Rptr", "2 of 2 gateways", 12, "direct", true],
    ["TEST Cedar Rptr", "1 of 2 gateways", 3, "not recorded", false],
    ["Node eeeeeeee", "1 of 2 gateways", 1, "4 hops", false],
  ]);
  assert.equal(reachRows({ ...answer, radiosAsked: 1 }, places)[0].gateways, "2 gateways");
  assert.equal(reachCount(answer), "3 nodes had an announcement recorded.");
  assert.equal(reachCount({ ...answer, totalNodes: 80, truncated: true }), "The 3 nodes heard most, of 80 whose announcements were recorded.");
  assert.match(reachCount({ ...answer, nodes: [], totalNodes: 0 }), /not proof that none was in reach/);
});

test("a node's reach: who heard it and how far, and an empty answer is not out of reach", () => {
  const heardBy = (r, min, median, max, adverts = 5) => ({ radio: r, adverts, copies: adverts, hopsMin: min, hopsMedian: median, hopsMax: max, firstHeardAt: "2026-12-10T05:00:00Z", lastHeardAt: "2026-12-11T03:00:00Z" });
  const answer = { ...win, node: alder, adverts: 6, advertsCapped: false, radiosAsked: 3, radios: [heardBy(ridge, 0, 0, 0), heardBy(harbor, 2, 3, 5, 1)] };
  const view = reachOfView(answer, places);
  assert.deepEqual([view.name, view.at, view.title], ["TEST Alder Rptr", [-120.3, 38.3], "2 gateways heard its announcements"]);
  assert.deepEqual(view.gateways.map((g) => [g.name, g.hops, g.direct, !!g.at]), [["TEST Ridge Gtwy", "heard directly", true, true], ["TEST Harbor Gtwy", "through 2 to 5 repeaters, typically 3", false, false]]);
  const said = view.lines.join(" ");
  assert.match(said, /1 other gateway has none on record\. That can mean out of reach, not listening then, or an announcement that never came/);
  assert.match(said, /says nothing of whether a gateway's own transmissions reach the node/);
  assert.match(said, /A gateway that cannot be placed is listed here and not drawn\./);
  // On the map: a line to the placed gateway only, the direct links faded, the node marked as chosen.
  const hears = heardFromView(heardFrom([radio(ridge, [row({ node: alder, packets: 700 })])]), places);
  const features = mapFeatures(hears, [], places, view);
  assert.deepEqual(features.filter((f) => f.properties.kind === "reach").map((f) => [f.properties.label, f.properties.tone]), [["TEST Alder Rptr is heard by TEST Ridge Gtwy", "lupine"]]);
  assert.match(features.find((f) => f.properties.kind === "reach").properties.description, /The line is not the route its packets took\./);
  assert.equal(features.find((f) => f.properties.kind === "hears").properties.opacity, 0.2);
  assert.equal(features.find((f) => f.properties.id === `node:${alder.id}`).properties.chosen, true);
  // Nobody recorded it: unknown, not out of reach.
  const none = reachOfView({ ...answer, radios: [] }, places);
  assert.equal(none.title, "No gateway recorded its announcements in these hours");
  assert.match(none.lines.join(" "), /That is not proof it is out of reach/);
  // Under the cap an empty list is not a finding about these hours at all: the figures may be short of the truth.
  const capped = reachOfView({ ...answer, radios: [], advertsCapped: true }, places);
  assert.equal(capped.title, "No gateway is listed for the announcements that were counted");
  assert.doesNotMatch(capped.title + capped.lines.join(" "), /No gateway recorded its announcements/);
  assert.match(capped.lines.join(" "), /newest 2,000 announcements were counted, so this may be short of the truth.+out of reach, may not have been listening, or the node may not have announced/);
  assert.match(reachOfView({ ...answer, advertsCapped: true }, places).lines.join(" "), /may be short of the truth: a gateway that recorded only earlier ones is not listed/);
  assert.doesNotMatch(JSON.stringify(none), /out of range|unreachable|cannot reach/i);
  // A node that cannot be placed is answered all the same, and draws nothing.
  const unplaced = reachOfView({ ...answer, node: cedar }, places);
  assert.equal(unplaced.at, undefined);
  assert.match(unplaced.lines.join(" "), /Not on the map: it shares no position\./);
  assert.equal(mapFeatures(hears, [], places, unplaced).filter((f) => f.properties.kind === "reach").length, 0);
});

test("said once: one way only", () => {
  assert.match(ABOUT, /one way: what a gateway heard\. It says nothing of what a gateway can reach\./);
});

test("a position that could not be read is said as that, never as a node that shares none", () => {
  const answer = heardFrom([radio(ridge, [row({ prefix: "a1a1", node: alder, packets: 70 }), row({ prefix: "c3c3", node: cedar, packets: 9 })])]);
  // The read failed: nobody is said to share no position.
  const failed = placeIndex([], "failed"), lost = heardFromView(answer, failed);
  assert.equal(unplaced(failed, alder.id), "could not be placed: where the nodes are could not be read");
  assert.deepEqual(lost[0].notes, ["Where the nodes are could not be read, so nothing this gateway hears is drawn. That is not “shares no position”."]);
  assert.doesNotMatch(JSON.stringify([lost, reachRows({ ...win, radiosAsked: 1, totalNodes: 1, truncated: false, nodes: [{ node: alder, radios: 1, adverts: 2, hopsMin: 0, lastHeardAt: win.to }] }, failed)]), /shares? no position"|shares no position[,.;]/);
  assert.match(drawnText(lost, failed), /^Where the nodes are could not be read, so nothing is drawn\. Nobody is said to share no position/);
  const of = reachOfView({ ...win, node: alder, adverts: 1, advertsCapped: false, radiosAsked: 1, radios: [] }, failed);
  assert.match(of.lines.join(" "), /Not on the map: it could not be placed: where the nodes are could not be read\./);
  // The list was cut short: a node in it without a position shares none; one missing from it may have one.
  const partial = placeIndex([event(ridge, 38.2, -120.4), event(cedar)], "partial");
  assert.equal(unplaced(partial, cedar.id), "shares no position");
  assert.equal(unplaced(partial, alder.id), "could not be placed: the list of nodes was not read to its end");
  assert.equal(unplaced(partial, ridge.id), "");
  assert.deepEqual(heardFromView(answer, partial)[0].notes, ["2 nodes it hears are not drawn: could not be placed: the list of nodes was not read to its end; shares no position."]);
  assert.match(drawnText(heardFromView(answer, partial), partial), /The list of nodes was not read to its end, so some that have a position may be missing from the map\.$/);
  // Read whole: one without a report is said to have none, not to share no position.
  assert.equal(unplaced(places, id("ee")), "has no report on record (it may have expired), so no position");
  assert.equal(unplaced(places, cedar.id), "shares no position");
  assert.match(drawnText(heardFromView(answer, places), places), /^1 link is drawn/);
});

test("no gateway in the answer is a zero only while a gateway is reporting", () => {
  const unknown = [["unknown", 0], ["behind", 0], ["silent", 0], ["loading", 0], ["current", 0]];
  const none = { ...win, radiosAsked: 0, totalNodes: 0, truncated: false, nodes: [] };
  for (const [state, reporting] of unknown) {
    const s = heardStats([], { state, reporting });
    assert.deepEqual([s.known, s.gateways.value, s.nodes.value], [false, "Not known", "Not known"], state);
    // The announcements' count is under the same rule.
    const a = announcedStat(none, { state, reporting });
    assert.deepEqual([a.known, a.value], [false, "Not known"], state);
    assert.doesNotMatch(JSON.stringify([s, a]), /"0"|hears nobody"/);
    assert.notEqual(zeroUnknown({ state, reporting }), "");
  }
  assert.match(heardStats([], { state: "unknown", reporting: 0 }).gateways.sub, /^No gateway is in this answer, and whether any gateway is reporting could not be read\. That is not “none heard”\.$/);
  assert.match(heardStats([], { state: "behind", reporting: 0 }).gateways.sub, /record is not current/);
  // The record is current and every listed gateway is quiet: still no finding.
  assert.match(heardStats([], { state: "current", reporting: 0 }).gateways.sub, /^No gateway is in this answer, and no gateway is reporting now\. That is not “none heard”\.$/);
  assert.match(announcedStat(none, { state: "current", reporting: 0 }).sub, /^No node's announcement is in this answer, and no gateway is reporting now/);
  assert.match(reachCount(none, false), /Whether a gateway was listening is not known, so that is not “none announced”\./);
  assert.match(NONE_REPORTING, /a zero here would not be a finding/);
  // A gateway is reporting: then a zero is what was recorded.
  const on = { state: "current", reporting: 1 };
  const zero = heardStats([], on);
  assert.deepEqual([zero.known, zero.gateways.value], [true, "0"]);
  assert.match(zero.gateways.sub, /not “hears nobody”/);
  assert.deepEqual(announcedStat(none, on), { known: true, value: "0", sub: "nodes whose announcements a gateway recorded" });
  assert.equal(zeroUnknown(on), "");
  // A count above zero is the answer's, whatever the record's state.
  assert.deepEqual(announcedStat({ ...none, totalNodes: 7 }, { state: "behind", reporting: 0 }), { known: true, value: "7", sub: "nodes whose announcements a gateway recorded" });
  const view = heardFromView(heardFrom([radio(ridge, [row({ node: alder }), row({ prefix: "e1", candidates: 3 })])]), places);
  const some = heardStats(view, { state: "behind", reporting: 0 });
  assert.deepEqual([some.gateways.value, some.gateways.sub, some.nodes.value], ["1", "TEST Ridge Gtwy", "1"]);
  assert.match(some.nodes.sub, /named by inference from a key prefix · 1 more prefix names no single node/);
});

test("a row is a node's only when its prefix could name one: the page refuses a one-byte or shared prefix even when a node is given", () => {
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 1, node: alder })), true);
  assert.equal(namesNode(row({ prefix: "a1", candidates: 1, node: alder })), false);
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 3, node: alder })), false);
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 1, node: null })), false);
  const view = heardFromView(heardFrom([radio(ridge, [row({ prefix: "a1", candidates: 1, node: alder, packets: 50 }), row({ prefix: "b2b2", candidates: 2, node: birch, packets: 40 }), row({ prefix: "b2b2b2", candidates: 1, node: birch, packets: 3 })])]), places);
  assert.deepEqual(view[0].nodes.map((n) => [n.name, n.packets]), [["TEST Birch Rptr", 3]]);
  assert.deepEqual(view[0].prefixes.map((p) => p.prefix), ["a1", "b2b2"]);
  const features = mapFeatures(view, [], places);
  assert.deepEqual(features.filter((f) => f.properties.kind === "hears").map((f) => f.properties.node), [birch.id]);
  assert.match(features.find((f) => f.properties.kind === "hears").properties.description, /named by inference from a key prefix/);
  assert.match(INFERENCE, /is an inference: .+ A one-byte prefix, or one that several nodes share, is never named or drawn\./);
});

test("a node's or gateway's name is a stranger's text too: one line, cut, without direction overrides, and blank is no name", () => {
  const cp = (...codes) => String.fromCodePoint(...codes);
  const long = { id: id("d4"), name: "W".repeat(200) }, flipped = { id: id("d5"), name: `${cp(0x202e)}rtpR tseT` }, blank = { id: id("d6"), name: cp(0x3164, 0x3164) };
  const view = heardFromView(heardFrom([radio({ id: ridge.id, name: `${cp(0x202e)}M`.repeat(100) }, [row({ prefix: "d4d4", node: long }), row({ prefix: "d5d5", node: flipped }), row({ prefix: "d6d6", node: blank })])]), places);
  assert.equal(view[0].name, "M".repeat(64) + " [cut]");
  assert.doesNotMatch(view[0].name, new RegExp(cp(0x202e)));
  assert.deepEqual(view[0].nodes.map((n) => n.name).sort(), ["Node d6d6d6d6", "W".repeat(64) + " [cut]", "rtpR tseT"].sort());
  const rows = reachRows({ ...win, radiosAsked: 1, totalNodes: 1, truncated: false, nodes: [{ node: long, radios: 1, adverts: 2, hopsMin: 0, lastHeardAt: win.to }] }, places);
  assert.equal(rows[0].name, "W".repeat(64) + " [cut]");
  assert.equal(reachOfView({ ...win, node: flipped, adverts: 1, advertsCapped: false, radiosAsked: 1, radios: [] }, places).name, "rtpR tseT");
  assert.equal(absentGateways([], [blank], undefined)[0].name, "A gateway without a name");
});

test("the announcements' own window is said, and that it was shortened", () => {
  assert.equal(advertWindowText(win), "The table and “Nodes announced” cover Dec 9, 20:00 to Dec 10, 20:00 PT (24 whole hours). The hour in progress is not counted.");
  assert.match(advertWindowText({ ...win, from: "2026-12-11T01:00:00Z", windowShortened: true }), /cover Dec 10, 17:00 to 20:00 PT \(3 whole hours\)\. The service read fewer hours than asked/);
  assert.equal(advertWindowText({ from: "", to: "" }), "The table and “Nodes announced”: The service did not say which hours it read.");
  assert.equal(announcedSub(win), "nodes whose announcements a gateway recorded");
  assert.match(announcedSub({ ...win, windowShortened: true }), /over fewer hours than asked$/);
});
