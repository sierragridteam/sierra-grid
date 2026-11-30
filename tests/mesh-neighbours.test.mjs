import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceKm, neighbourFacts, neighbourFeatures, VIEW_KM, neighbourSummary, neighbours } from "../src/lib/mesh-neighbours.ts";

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
  assert.deepEqual(list.map((n) => [n.name, n.observations, !!n.coordinates]), [
    ["SIERRA Arnold Summit", 279, true],
    ["Somebody's roof", 40, false],
    ["Bear Valley", 2, true],
    [`Node ${unknown.slice(0, 8)}`, 1, false],
  ]);
  assert.ok(Math.abs(list[0].distanceKm - distanceKm(at, [-120.35, 38.25])) < 1e-9);
  assert.ok(list[0].distanceKm > 6 && list[0].distanceKm < 8);
  assert.equal(list[1].distanceKm, undefined);
});

test("the map gets a muted line and a point per placed neighbour; width is traffic", () => {
  const features = neighbourFeatures(at, neighbours(me, result, at));
  const lines = features.filter((f) => f.properties.kind === "link"), points = features.filter((f) => f.properties.kind === "neighbour");
  assert.deepEqual(lines.map((f) => [f.properties.label, f.properties.tone]), [["Link to SIERRA Arnold Summit", "muted"], ["Link to Bear Valley", "muted"]]);
  assert.ok(lines.every((f) => f.properties.opacity < 0.6));
  assert.ok(lines[0].properties.weight > lines[1].properties.weight);
  assert.deepEqual(lines[0].geometry.coordinates, [at, [-120.35, 38.25]]);
  assert.deepEqual(points.map((f) => [f.properties.shortLabel, f.geometry.coordinates]), [["Arnold Summit", [-120.35, 38.25]], ["Bear Valley", [-120.04, 38.47]]]);
  assert.deepEqual(neighbourFeatures(at, []), [], "nothing placed, nothing added: the report keeps its plain pin");
});

test("the first view is a set distance around the node, however far its links run", () => {
  const far = "ff".repeat(32);
  const wide = { ...result, links: [...result.links, { a: me, b: far, observations: 60, bestSnr: 6, daysActive: 2, lastSeen: ago(20) }],
    nodes: { ...result.nodes, [far]: { name: "Valley Tower", nodeType: "repeater", status: "ACTIVE", location: { lat: 37.3, lng: -121.9 } } } };
  const view = (list) => neighbourFeatures(at, list).filter((f) => f.properties.focus);
  const near = view(neighbours(me, result, at)), withFar = view(neighbours(me, wide, at));
  // Only two unseen corner points set the view, and a far neighbour does not move them.
  assert.deepEqual(withFar, near);
  assert.deepEqual(near.map((f) => [f.properties.kind, f.properties.opacity, f.properties.radius]), [["view", 0, 0], ["view", 0, 0]]);
  // The corners sit inside VIEW_KM: the map's own padding carries the view out to it.
  for (const f of near) {
    const [lng, lat] = f.geometry.coordinates;
    const north = distanceKm(at, [at[0], lat]), east = distanceKm(at, [lng, at[1]]);
    assert.ok(Math.abs(north - east) < 0.1 && north > VIEW_KM / 2 && north < VIEW_KM);
  }
  const list = neighbours(me, wide, at);
  assert.equal(neighbourSummary(list, "72h", true), "5 neighbors observed in the last 72 h; 2 share no position and are not drawn. 2 are beyond the map's first view: drag or zoom out to see them.");
});

test("the note counts every neighbour and says which could not be drawn; none observed is not none", () => {
  const list = neighbours(me, result, at);
  assert.equal(neighbourSummary(list, "72h", true), "4 neighbors observed in the last 72 h; 2 share no position and are not drawn. 1 is beyond the map's first view: drag or zoom out to see it.");
  assert.equal(neighbourSummary(list.slice(0, 1), "72h", true), "1 neighbor observed in the last 72 h.");
  assert.equal(neighbourSummary(list, "72h", false), "4 neighbors observed in the last 72 h. This node shares no position, so they are not drawn.");
  assert.match(neighbourSummary([], "72h", true), /^No neighbors observed in the last 72 h\. .*does not mean it has none\.$/);
});

test("a neighbour's card states the link: traffic, when, and distance when both are placed", () => {
  const [arnold, roof] = neighbours(me, result, at);
  assert.deepEqual(neighbourFacts(arnold, now).map((f) => `${f.label}: ${f.value}`), ["Packets: 279", "Last seen: 5 min ago", "Distance: 7.3 km"]);
  assert.deepEqual(neighbourFacts(roof, now).map((f) => f.label), ["Packets", "Last seen"]);
});
