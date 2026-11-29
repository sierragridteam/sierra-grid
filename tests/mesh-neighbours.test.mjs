import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceKm, neighbourFacts, neighbourFeatures, neighbourSummary, neighbours } from "../src/lib/mesh-neighbours.ts";

const now = Date.parse("2026-11-29T12:00:00Z");
const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
const me = "aa".repeat(32), busy = "bb".repeat(32), faint = "cc".repeat(32), hidden = "dd".repeat(32), unknown = "ee".repeat(32);
const at = [-120.27, 38.23];
const result = {
  window: "72h",
  links: [
    { a: faint, b: me, observations: 2, bestSnr: -1.5, daysActive: 1, lastSeen: ago(600) },
    { a: me, b: busy.toUpperCase(), observations: 279, bestSnr: 12.8, daysActive: 3, lastSeen: ago(5) },
    { a: hidden, b: me, observations: 40, bestSnr: 4, daysActive: 2, lastSeen: ago(90) },
    { a: me, b: unknown, observations: 1, bestSnr: 0, daysActive: 1, lastSeen: ago(30) },
    // Not this node's: ignored even if the service sent it.
    { a: busy, b: faint, observations: 999, bestSnr: 9, daysActive: 3, lastSeen: ago(1) },
  ],
  nodes: {
    [busy]: { name: "SIERRA Arnold Summit", nodeType: "repeater", status: "ACTIVE", location: { lat: 38.25, lng: -120.35 } },
    [faint]: { name: "Bear Valley", nodeType: "repeater", status: "ACTIVE", location: { lat: 38.47, lng: -120.04 } },
    [hidden]: { name: "Somebody's roof", nodeType: "companion", status: "ACTIVE", location: null },
  },
};

test("neighbours are the other end of each of the node's links, busiest first, placed only where a position is shared", () => {
  const list = neighbours(me, result, at);
  assert.deepEqual(list.map((n) => [n.name, n.observations, n.strength, !!n.coordinates]), [
    ["SIERRA Arnold Summit", 279, "strong", true],
    ["Somebody's roof", 40, "fair", false],
    ["Bear Valley", 2, "weak", true],
    [`Node ${unknown.slice(0, 8)}`, 1, "weak", false],
  ]);
  assert.ok(Math.abs(list[0].distanceKm - distanceKm(at, [-120.35, 38.25])) < 1e-9);
  assert.ok(list[0].distanceKm > 6 && list[0].distanceKm < 8);
  assert.equal(list[1].distanceKm, undefined);
});

test("the map gets a line and a point per placed neighbour: colour is signal, width is traffic, a link seen this hour flows", () => {
  const features = neighbourFeatures(at, neighbours(me, result, at), now);
  const lines = features.filter((f) => f.properties.kind === "link"), points = features.filter((f) => f.properties.kind === "neighbour");
  assert.deepEqual(lines.map((f) => [f.properties.label, f.properties.tone, f.properties.flow]), [["Link to SIERRA Arnold Summit", "pine", true], ["Link to Bear Valley", "manzanita", false]]);
  assert.ok(lines[0].properties.weight > lines[1].properties.weight);
  assert.deepEqual(lines[0].geometry.coordinates, [at, [-120.35, 38.25]]);
  assert.deepEqual(points.map((f) => [f.properties.shortLabel, f.geometry.coordinates]), [["Arnold Summit", [-120.35, 38.25]], ["Bear Valley", [-120.04, 38.47]]]);
});

test("the first view is the node and its nearby neighbours; far ones are drawn but do not set it", () => {
  const far = "ff".repeat(32);
  const wide = { ...result, links: [...result.links, { a: me, b: far, observations: 60, bestSnr: 6, daysActive: 2, lastSeen: ago(20) }],
    nodes: { ...result.nodes, [far]: { name: "Valley Tower", nodeType: "repeater", status: "ACTIVE", location: { lat: 37.3, lng: -121.9 } } } };
  const list = neighbours(me, wide, at);
  const points = neighbourFeatures(at, list, now).filter((f) => f.properties.kind === "neighbour");
  assert.deepEqual(points.map((f) => [f.properties.label, f.properties.focus]), [["SIERRA Arnold Summit", true], ["Valley Tower", false], ["Bear Valley", true]]);
  assert.equal(neighbourSummary(list, "72h", true), "5 neighbors observed in the last 72 h; 2 share no position and are not drawn. 1 is more than 50 km away: zoom out to see it.");
  // With no neighbour nearby, the view is all of them.
  const only = neighbours(me, { ...wide, links: wide.links.slice(-1) }, at);
  assert.equal(neighbourFeatures(at, only, now).find((f) => f.properties.kind === "neighbour").properties.focus, true);
  assert.equal(neighbourSummary(only, "72h", true), "1 neighbor observed in the last 72 h.");
});

test("the note counts every neighbour and says which could not be drawn; none observed is not none", () => {
  const list = neighbours(me, result, at);
  assert.equal(neighbourSummary(list, "72h", true), "4 neighbors observed in the last 72 h; 2 share no position and are not drawn.");
  assert.equal(neighbourSummary(list.slice(0, 1), "72h", true), "1 neighbor observed in the last 72 h.");
  assert.equal(neighbourSummary(list, "72h", false), "4 neighbors observed in the last 72 h. This node shares no position, so they are not drawn.");
  assert.match(neighbourSummary([], "72h", true), /^No neighbors observed in the last 72 h\. .*does not mean it has none\.$/);
});

test("a neighbour's card states the link: signal, traffic, when, and distance when both are placed", () => {
  const [arnold, roof] = neighbours(me, result, at);
  assert.deepEqual(neighbourFacts(arnold, now).map((f) => `${f.label}: ${f.value}`), ["Best SNR: 12.8 dB", "Packets: 279", "Last seen: 5 min ago", "Distance: 7.3 km"]);
  assert.deepEqual(neighbourFacts(roof, now).map((f) => f.label), ["Best SNR", "Packets", "Last seen"]);
});
