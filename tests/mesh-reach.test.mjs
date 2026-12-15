import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT, GATEWAY_LEAD, HEARD_BY_NOTE, HOW_TO_READ, NONE_REPORTING, PREFIXES_SHOWN, RETRY_DEFAULT_S, RETRY_MAX_S, RETRY_MIN_S, RETRY_TRIES, answerWords, drawnText,
  GATEWAY_TITLE, NOT_IDENTIFIED, SWITCH_MAX, gatewayChoices, gatewayPage, heardFromView, noGatewaysText, hopsRange, mapFeatures, namesNode, nodeKey, placeIndex, reachOfView, readWithRetry, retryDelayMs, signalText, unplaced, windowText,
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
  assert.match(drawnText(g, places), /^2 lines drawn, to the named repeaters that share a position\.$/);
  assert.equal(signalText(NaN, NaN), "");
});

test("one gateway's map: the gateway, each named node with a position and a line between; everything else is listed", () => {
  const view = heardFromView(heardFrom([
    radio(ridge, [row({ node: alder, packets: 700 }), row({ prefix: "c3c3", node: cedar, packets: 9 }), row({ prefix: "e1", candidates: 4, packets: 300 })]),
    radio(harbor, [row({ prefix: "b2b2", node: birch, packets: 50 })], { truncated: true }),
  ]), places);
  const features = mapFeatures(view[0]);
  assert.deepEqual(features.map((f) => [f.properties.kind, f.properties.label]), [
    ["hears", "TEST Ridge Gtwy hears TEST Alder Rptr"],
    ["gateway", "TEST Ridge Gtwy"],
    ["node", "TEST Alder Rptr"],
  ]);
  // No feature for a prefix, a node without a position, or anything another gateway hears.
  const text = JSON.stringify(features);
  for (const absent of ["e1", "TEST Cedar Rptr", "TEST Birch Rptr", "TEST Harbor Gtwy"]) assert.ok(!text.includes(`"${absent}`), absent);
  assert.deepEqual(features[0].geometry.coordinates, [[-120.3, 38.3], [-120.4, 38.2]]);
  assert.equal(features[0].properties.tone, "pine");
  assert.match(features[0].properties.description, /named by inference from a key prefix/);
  assert.equal(drawnText(view[0], places), "1 line drawn, to the named repeater that shares a position.");
  // A gateway that cannot be placed draws nothing, and says why; its list is whole.
  assert.deepEqual(mapFeatures(view[1]), []);
  assert.equal(drawnText(view[1], places), "This gateway shares no position, so nothing is drawn. What it heard is listed.");
  assert.equal(view[1].nodes.length, 1);
  assert.equal(view[1].truncated, true);
  // Where the nodes are could not be read: nothing is drawn, and the list is whole.
  const nowhere = heardFromView(heardFrom([radio(ridge, [row({ node: alder, packets: 700 })])]), new Map());
  assert.deepEqual(mapFeatures(nowhere[0]), []);
  assert.equal(nowhere[0].nodes.length, 1);
});

test("the list of gateways: everyone the Mesh page lists is named, and an absent one is never 'hears nobody'", () => {
  const view = heardFromView(heardFrom([radio(ridge, [row({ node: alder }), row({ prefix: "e1", candidates: 4, node: null })])]), places);
  const summit = { id: id("0c"), name: "TEST Summit Gtwy" }, peak = { key: "0D".repeat(32), name: "TEST Peak Gtwy" };
  const record = { state: "ready", receivers: [ridge, harbor, { ...summit, lastHeardHour: "2026-11-07T08:00:00Z" }], reportingIds: [ridge.id, harbor.id] };
  const choices = gatewayChoices(view, [peak, { key: "0a".repeat(32), name: "TEST Ridge Gtwy" }], record);
  // In the answer, then the monitors' list (the Mesh page's), then the gateways' record; nobody twice.
  assert.deepEqual(choices.map((c) => [c.name, c.kind]), [["TEST Ridge Gtwy", "heard"], ["TEST Peak Gtwy", "silent"], ["TEST Harbor Gtwy", "nothing"], ["TEST Summit Gtwy", "silent"]]);
  assert.equal(choices[0].line, "1 repeater heard directly · 1 prefix that names no single node");
  assert.equal(choices[1].key, "0d".repeat(32));
  // Monitored, and not in the gateways' record at all: named, and unknown.
  assert.equal(choices[1].line, "TEST Peak Gtwy has not reported what it hears: it is not in the gateways' record. What it hears is unknown, not nothing.");
  assert.match(choices[2].line, /^Reporting, and recorded nothing .+ That is not “hears nobody”\.$/);
  // Not reporting now, with the hour it last did.
  assert.match(choices[3].line, /^TEST Summit Gtwy has not reported what it hears since .+ PT\. What it hears now is unknown, not nothing\.$/);
  // The record is not current, or was not read: nobody is said to be reporting or not.
  assert.match(gatewayChoices(view, [peak], { ...record, reportingIds: undefined })[1].line, /The gateways' record is not current, so nothing is concluded\.$/);
  assert.match(gatewayChoices(view, [peak], { state: "failed", receivers: [] })[1].line, /Whether it is reporting could not be read, so nothing is concluded\.$/);
  // A read under way: a name and no claim. So too before the answer is read.
  assert.deepEqual(gatewayChoices(view, [peak], { state: "loading", receivers: [] })[1], { key: "0d".repeat(32), name: "TEST Peak Gtwy", kind: "unknown", line: "" });
  assert.deepEqual(gatewayChoices(undefined, [peak], record).map((c) => [c.name, c.line]), [["TEST Peak Gtwy", ""], ["TEST Ridge Gtwy", ""], ["TEST Harbor Gtwy", ""], ["TEST Summit Gtwy", ""]]);
  for (const c of choices) assert.doesNotMatch(c.line, /\b0 (repeaters|packets)\b/);
});

test("one gateway's page: its record, a real 'recorded nothing', or unknown; a key that is no gateway gets no page", () => {
  const view = heardFromView(heardFrom([radio(ridge, [row({ node: alder })])]), places);
  const summit = { id: id("0c"), name: "TEST Summit Gtwy" };
  const record = { state: "ready", receivers: [ridge, harbor, summit], reportingIds: [ridge.id, harbor.id] };
  const choices = gatewayChoices(view, [], record);
  const mine = gatewayPage("0a".repeat(32), view, choices);
  assert.equal(mine.title, "What TEST Ridge Gtwy hears");
  assert.equal(mine.hears.nodes.length, 1); assert.equal(mine.statement, undefined);
  // Reporting, with nothing in the answer: that is what was recorded, and it is headed so.
  const nothing = gatewayPage("0b".repeat(32), view, choices);
  assert.equal(nothing.title, "What TEST Harbor Gtwy hears");
  assert.equal(nothing.statement.title, "Recorded nothing in these hours");
  // Not reporting: unknown, by name.
  const silent = gatewayPage("0c".repeat(32), view, choices);
  assert.equal(silent.statement.title, "Not known");
  assert.match(silent.statement.text, /^TEST Summit Gtwy has not reported what it hears/);
  // The record is not current: the same gateway is not said to have recorded nothing.
  const stale = gatewayPage("0b".repeat(32), view, gatewayChoices(view, [], { ...record, reportingIds: undefined }));
  assert.equal(stale.statement.title, "Not known");
  // While the answer is read: the name, and no statement.
  assert.deepEqual(gatewayPage("0b".repeat(32), [], gatewayChoices(undefined, [], record)), { key: "0b".repeat(32), name: "TEST Harbor Gtwy", title: "What TEST Harbor Gtwy hears" });
  // A key no list names is not called a gateway.
  assert.equal(gatewayPage("ff".repeat(32), view, choices), undefined);
  assert.doesNotMatch(GATEWAY_TITLE + NOT_IDENTIFIED.text, /this gateway/i);
});

test("an empty list of gateways concludes only from reads that came back", () => {
  assert.equal(noGatewaysText({ record: "loading", monitors: "read", current: true }), "");
  assert.equal(noGatewaysText({ record: "ready", monitors: "loading", current: true }), "");
  assert.equal(noGatewaysText({ record: "failed", monitors: "read", current: true }), "No gateway is in the answer for these hours, and the gateways' record could not be read. Nothing is concluded from that.");
  assert.equal(noGatewaysText({ record: "ready", monitors: "failed", current: true }), "No gateway is in the answer for these hours, and the list of radios could not be read. Nothing is concluded from that.");
  assert.match(noGatewaysText({ record: "ready", monitors: "partial", current: true }), /the list of radios could not be read to its end\. Nothing is concluded/);
  assert.match(noGatewaysText({ record: "failed", monitors: "failed", current: false }), /the gateways' record and the list of radios could not be read\. Nothing is concluded/);
  assert.equal(noGatewaysText({ record: "ready", monitors: "read", current: false }), "No gateway is in the answer for these hours. Nothing is concluded from that.");
  assert.match(noGatewaysText({ record: "ready", monitors: "read", current: true }), /and none is listed\. That is what was recorded, not “hears nobody”\.$/);
  assert.equal(SWITCH_MAX, 5);
});

test("hops: not recorded is not zero, and zero is heard directly", () => {
  assert.equal(hopsRange(null, null, null), "hops not recorded");
  assert.equal(hopsRange(0, 0, 0), "heard directly");
  assert.equal(hopsRange(3, 3, 3), "through 3 repeaters");
  assert.equal(hopsRange(1, 1, 1), "through 1 repeater");
  assert.equal(hopsRange(2, 3, 5), "through 2 to 5 repeaters, typically 3");
  assert.equal(hopsRange(0, 1, 4), "directly, and through up to 4 repeaters, typically 1");
  assert.equal(hopsRange(2, null, 5), "through 2 to 5 repeaters");
});

test("which gateways hear a node: who and how far, and an empty answer is not out of reach", () => {
  const heardBy = (r, min, median, max, adverts = 5) => ({ radio: r, adverts, copies: adverts, hopsMin: min, hopsMedian: median, hopsMax: max, firstHeardAt: "2026-12-10T05:00:00Z", lastHeardAt: "2026-12-11T03:00:00Z" });
  const answer = { ...win, node: alder, adverts: 6, advertsCapped: false, radiosAsked: 3, radios: [heardBy(ridge, 0, 0, 0), heardBy(harbor, 2, 3, 5, 1)] };
  const view = reachOfView(answer);
  assert.deepEqual([view.name, view.title], ["TEST Alder Rptr", "2 gateways heard its announcements"]);
  // Each gateway carries its key, so the block can lead to what that gateway hears.
  assert.deepEqual(view.gateways.map((g) => [g.name, g.key, g.hops, g.direct]), [["TEST Ridge Gtwy", "0a".repeat(32), "heard directly", true], ["TEST Harbor Gtwy", "0b".repeat(32), "through 2 to 5 repeaters, typically 3", false]]);
  assert.match(view.lines.join(" "), /^1 other gateway has none on record: out of reach, not listening then, or no announcement came\. The record does not say which\.$/);
  assert.match(HEARD_BY_NOTE, /says nothing of whether a gateway's transmissions reach it/);
  // Nobody recorded it: unknown, not out of reach.
  const none = reachOfView({ ...answer, radios: [] });
  assert.equal(none.title, "No gateway recorded its announcements in these hours");
  assert.match(none.lines.join(" "), /That is not proof it is out of reach/);
  // Under the cap an empty list is not a finding about these hours at all: the figures may be short of the truth.
  const capped = reachOfView({ ...answer, radios: [], advertsCapped: true });
  assert.equal(capped.title, "No gateway is listed for the announcements that were counted");
  assert.doesNotMatch(capped.title + capped.lines.join(" "), /No gateway recorded its announcements/);
  assert.match(capped.lines.join(" "), /newest 2,000 announcements were counted, so this may be short of the truth.+out of reach, may not have been listening, or the node may not have announced/);
  assert.match(reachOfView({ ...answer, advertsCapped: true }).lines.join(" "), /may be short of the truth: a gateway that recorded only earlier ones is not listed/);
  assert.doesNotMatch(JSON.stringify(none), /out of range|unreachable|cannot reach/i);
  // A node without a name is its key's start, never an invented name.
  assert.equal(reachOfView({ ...answer, node: { id: id("ee"), name: "" } }).name, "Node eeeeeeee");
});

test("a position that could not be read is said as that, never as a node that shares none", () => {
  const answer = heardFrom([radio(ridge, [row({ prefix: "a1a1", node: alder, packets: 70 }), row({ prefix: "c3c3", node: cedar, packets: 9 })])]);
  // The read failed: nobody is said to share no position.
  const failed = placeIndex([], "failed"), lost = heardFromView(answer, failed);
  assert.equal(unplaced(failed, alder.id), "could not be placed: where the nodes are could not be read");
  assert.deepEqual(lost[0].notes, ["Where the nodes are could not be read, so nothing this gateway hears is drawn. That is not “shares no position”."]);
  assert.doesNotMatch(JSON.stringify(lost), /shares? no position"|shares no position[,.;]/);
  assert.match(drawnText(lost[0], failed), /^Where the nodes are could not be read, so nothing is drawn\. Nobody is said to share no position/);
  // The list was cut short: a node in it without a position shares none; one missing from it may have one.
  const partial = placeIndex([event(ridge, 38.2, -120.4), event(cedar)], "partial");
  assert.equal(unplaced(partial, cedar.id), "shares no position");
  assert.equal(unplaced(partial, alder.id), "could not be placed: the list of nodes was not read to its end");
  assert.equal(unplaced(partial, ridge.id), "");
  assert.deepEqual(heardFromView(answer, partial)[0].notes, ["2 nodes it hears are not drawn: could not be placed: the list of nodes was not read to its end; shares no position."]);
  assert.match(drawnText(heardFromView(answer, partial)[0], partial), /The list of nodes was not read to its end, so some that have a position may be missing from the map\.$/);
  // Read whole: one without a report is said to have none, not to share no position.
  assert.equal(unplaced(places, id("ee")), "has no report on record (it may have expired), so no position");
  assert.equal(unplaced(places, cedar.id), "shares no position");
  assert.match(drawnText(heardFromView(answer, places)[0], places), /^1 line drawn/);
});

test("the warning when no gateway is reporting", () => {
  assert.match(NONE_REPORTING, /not a gateway that hears nobody/);
});

test("a row is a node's only when its prefix could name one: the page refuses a one-byte or shared prefix even when a node is given", () => {
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 1, node: alder })), true);
  assert.equal(namesNode(row({ prefix: "a1", candidates: 1, node: alder })), false);
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 3, node: alder })), false);
  assert.equal(namesNode(row({ prefix: "a1a1", candidates: 1, node: null })), false);
  const view = heardFromView(heardFrom([radio(ridge, [row({ prefix: "a1", candidates: 1, node: alder, packets: 50 }), row({ prefix: "b2b2", candidates: 2, node: birch, packets: 40 }), row({ prefix: "b2b2b2", candidates: 1, node: birch, packets: 3 })])]), places);
  assert.deepEqual(view[0].nodes.map((n) => [n.name, n.packets]), [["TEST Birch Rptr", 3]]);
  assert.deepEqual(view[0].prefixes.map((p) => p.prefix), ["a1", "b2b2"]);
  const features = mapFeatures(view[0]);
  assert.deepEqual(features.filter((f) => f.properties.kind === "hears").map((f) => f.properties.node), [birch.id]);
  assert.match(features.find((f) => f.properties.kind === "hears").properties.description, /named by inference from a key prefix/);
});

test("a node's or gateway's name is a stranger's text too: one line, cut, without direction overrides, and blank is no name", () => {
  const cp = (...codes) => String.fromCodePoint(...codes);
  const long = { id: id("d4"), name: "W".repeat(200) }, flipped = { id: id("d5"), name: `${cp(0x202e)}rtpR tseT` }, blank = { id: id("d6"), name: cp(0x3164, 0x3164) };
  const view = heardFromView(heardFrom([radio({ id: ridge.id, name: `${cp(0x202e)}M`.repeat(100) }, [row({ prefix: "d4d4", node: long }), row({ prefix: "d5d5", node: flipped }), row({ prefix: "d6d6", node: blank })])]), places);
  assert.equal(view[0].name, "M".repeat(64) + " [cut]");
  assert.doesNotMatch(view[0].name, new RegExp(cp(0x202e)));
  assert.deepEqual(view[0].nodes.map((n) => n.name).sort(), ["Node d6d6d6d6", "W".repeat(64) + " [cut]", "rtpR tseT"].sort());
  assert.equal(reachOfView({ ...win, node: long, adverts: 1, advertsCapped: false, radiosAsked: 1, radios: [] }).name, "W".repeat(64) + " [cut]");
  assert.equal(reachOfView({ ...win, node: flipped, adverts: 1, advertsCapped: false, radiosAsked: 1, radios: [] }).name, "rtpR tseT");
  assert.equal(gatewayChoices(view, [], { state: "ready", receivers: [] })[0].name, "M".repeat(64) + " [cut]");
  assert.equal(gatewayChoices([], [], { state: "ready", receivers: [blank] })[0].name, "A gateway without a name");
});
