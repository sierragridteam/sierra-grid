import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeArchives } from "../src/lib/fleet.ts";
import { attention, layerClock, LAYERS_STALE_MS, errorRateRows, heatmapRows, hourBuckets, lastActive, linkLook, linkStrength, nodeTone, readLayers } from "../src/lib/mesh-fleet.ts";

const now = Date.parse("2026-11-10T00:00:00Z");
const H = 3_600_000;
const node = (over = {}) => ({ key: "k1", name: "Node A", type: "repeater", inRegion: true, lastRelayedAt: now - 10 * 60_000, ...over });
const sample = (t, extra = {}) => ({ reading: { reportedAt: new Date(t).toISOString(), reporterId: "alanpi", uptimeSeconds: String(Math.round((t - (now - 30 * H)) / 1000)), batteryVolts: 4.0, packetsReceived: "0", recvErrors: "0", temperatureC: 20, ...extra } });
const archive = (samples, extra = {}) => ({ samples, cadenceSeconds: "1200", reboots: [], coverage: {}, ...extra });

test("signal bands, for a reading that is of the link", () => {
  assert.deepEqual([12, 8, 5, 3, 2.9, -1.5].map(linkStrength), ["strong", "strong", "fair", "fair", "weak", "weak"]);
});

test("a link is drawn by what it carried and when, never by bestSnr", () => {
  const look = (observations, age, extra) => linkLook({ observations, lastSeen: now - age, ...extra }, 1000, now);
  assert.deepEqual(look(1000, H), { tone: "pine", weight: 2.75, opacity: 0.85 });
  assert.ok(look(1000, H).weight > look(250, H).weight && look(250, H).weight > look(2, H).weight);
  assert.ok(look(2, H).weight < 1 && look(2, H).opacity < 0.4);
  assert.equal(look(250, 25 * H).tone, "muted");
  assert.ok(look(250, 25 * H).opacity < look(250, H).opacity);
  assert.deepEqual(look(250, H, { bestSnr: -5 }), look(250, H, { bestSnr: 13 }));
  assert.deepEqual(linkLook({ observations: 0, lastSeen: now }, 0, now).weight, 0.75);
});

test("the layers give nodes here, nodes beyond and links, without the link layer too", () => {
  const point = (publicKey, over = {}) => ({ geometry: { type: "Point", coordinates: [-120, 38] }, properties: { headline: publicKey, mesh: { publicKey, name: publicKey, lastHeardAt: "2026-11-09T23:00:00Z", ...over } } });
  const link = { geometry: { type: "LineString", coordinates: [[-120, 38], [-121, 38]] }, properties: { meshLink: { a: "a", b: "b", observations: 4, bestSnr: 9, lastSeen: "2026-11-09T22:00:00Z" } } };
  const got = readLayers({ features: [point("a")] }, { features: [point("a"), point("b", { inRegion: false, lastHeardAt: "nonsense" }), link] });
  assert.deepEqual(got.nodes.map((n) => [n.key, n.inRegion, n.lastHeardAt]), [["a", true, now - H], ["b", false, undefined]]);
  assert.deepEqual([got.links.length, got.links[0].lastSeen], [1, now - 2 * H]);
  assert.deepEqual(readLayers({ features: [point("a")] }, null).links, []);
});

test("activity ignores future stamps from drifting node clocks", () => {
  assert.equal(lastActive(node({ lastHeardAt: now + 5 * H, lastRelayedAt: now - H }), now), now - H);
});

test("a healthy, active node needs no attention and shows as live", () => {
  const n = node({ admin: { lastSuccessAt: now - 20 * 60_000, reporterId: "alanpi" }, reachability: "REACHABLE" });
  const a = attention([n], new Map([["k1", archive([sample(now - 3 * H), sample(now - 2 * H), sample(now - H)])]]), now);
  assert.deepEqual(a, []);
  assert.equal(nodeTone(n, undefined, now), "pine");
});

test("silence, unreachability, low and falling battery, and reboots are ranked with reasons", () => {
  const quiet = node({ key: "q", name: "Quiet", lastRelayedAt: now - 20 * H });
  const silent = node({ key: "s", name: "Silent", lastRelayedAt: now - 5 * 24 * H });
  const sick = node({ key: "b", name: "Sick", lastRelayedAt: now - 30 * H, reachability: "UNREACHABLE", admin: { lastSuccessAt: now - 9 * 24 * H, reporterId: "alanpi" } });
  const draining = node({ key: "d", name: "Draining", admin: { lastSuccessAt: now - 10 * 60_000 }, reachability: "REACHABLE" });
  const archives = new Map([
    ["d", archive([sample(now - 20 * H, { batteryVolts: 3.85 }), sample(now - 10 * H, { batteryVolts: 3.75 }), sample(now - H, { batteryVolts: 3.62 })], { reboots: [new Date(now - 5 * H).toISOString()] })],
  ]);
  const a = attention([quiet, silent, sick, draining, node({ key: "away", name: "Away", inRegion: false, lastRelayedAt: now - 9 * 24 * H })], archives, now);
  assert.deepEqual(a.map((x) => [x.node.name, x.worst]), [["Sick", "alarm"], ["Silent", "alarm"], ["Draining", "warn"], ["Quiet", "warn"]]);
  assert.deepEqual(a.find((x) => x.node.name === "Draining").issues.map((i) => i.text), ["Battery low · 3.62 V", "Battery falling · −0.23 V in 24 h", "Rebooted in the last 24 h"]);
  assert.equal(a.find((x) => x.node.name === "Silent").issues[0].text, "Silent on the mesh for 5 days");
  assert.equal(nodeTone(sick, a[0], now), "alarm");
});

test("mesh activity and a monitor's read are separate: each qualifies the other, neither alarms alone", () => {
  // Relaying ten minutes ago; its monitor has had no answer for nine days (the monitor's gateway lost power).
  const relaying = node({ key: "r", name: "Relaying", reachability: "UNREACHABLE", admin: { lastSuccessAt: now - 9 * 24 * H, reporterId: "alanpi" } });
  // Read by the relay's monitor ten minutes ago; nothing from it has reached the Grid for three days.
  const read = node({ key: "m", name: "Read", lastRelayedAt: now - 3 * 24 * H, reachability: "REACHABLE", admin: { lastSuccessAt: now - 10 * 60_000, reporterId: "relay" } });
  // A read two hours old is past the relay's schedule: it says nothing about now.
  const stale = node({ key: "o", name: "Stale read", lastRelayedAt: now - 3 * 24 * H, reachability: "REACHABLE", admin: { lastSuccessAt: now - 2 * H, reporterId: "relay" } });
  const a = attention([relaying, read, stale], new Map(), now);
  const of = (name) => a.find((x) => x.node.name === name);
  assert.equal(lastActive(read, now), now - 3 * 24 * H);
  assert.deepEqual([of("Relaying").worst, of("Relaying").issues.map((i) => i.text)], ["warn", ["Monitor can't reach it (last 9 days ago) · active on the mesh 10 min ago"]]);
  assert.deepEqual([of("Read").worst, of("Read").issues.map((i) => i.text)], ["warn", ["Silent on the mesh for 3 days · a monitor read it 10 min ago"]]);
  assert.deepEqual([of("Stale read").worst, of("Stale read").issues.map((i) => i.text)], ["alarm", ["Silent on the mesh for 3 days"]]);
});

test("heatmap rows are hourly means; missing hours stay null", () => {
  const buckets = hourBuckets(now, 1);
  assert.equal(buckets.length, 24);
  assert.equal(buckets.at(-1), now - H);
  const rows = heatmapRows([node()], new Map([["k1", archive([sample(now - 90 * 60_000, { batteryVolts: 3.9 }), sample(now - 80 * 60_000, { batteryVolts: 4.1 })])]]), "batteryVolts", buckets);
  assert.equal(rows[0].values.at(-2), 4.0);
  assert.equal(rows[0].values.at(-1), null);
});

test("error rate is errors over everything received, per hour", () => {
  const buckets = hourBuckets(now, 1);
  // Every 20 minutes: 600 received and 200 errors per interval, so errors are 25% of intake.
  const samples = [0, 1, 2, 3].map((i) => sample(now - 80 * 60_000 + i * 20 * 60_000, { packetsReceived: String(600 * i), recvErrors: String(200 * i) }));
  const [row] = errorRateRows([node()], new Map([["k1", archive(samples)]]), buckets);
  const values = row.values.filter((v) => v !== null);
  assert.ok(values.length > 0);
  for (const v of values) assert.ok(Math.abs(v - 25) < 1e-9, `got ${v}`);
});

test("a battery that was low when its readings stopped is still said, with its age", () => {
  const n = node({ key: "c", name: "Camp", lastRelayedAt: now - H, admin: { lastSuccessAt: now - 60 * H } });
  const [a] = attention([n], new Map([["c", archive([sample(now - 70 * H, { batteryVolts: 3.6 }), sample(now - 60 * H, { batteryVolts: 3.3 })])]]), now);
  assert.equal(a.worst, "alarm");
  assert.match(a.issues.find((i) => /Battery low/.test(i.text)).text, /^Battery low · 3\.30 V, read .+ ago$/);
  assert.ok(!a.issues.some((i) => /falling/.test(i.text)));
});

test("once refreshes fail, time stops at the last read: a node does not fall silent because the page stopped reading", () => {
  assert.deepEqual(layerClock(now, now + 60_000, true), { now: now + 60_000, stale: false });
  assert.deepEqual(layerClock(now, now + LAYERS_STALE_MS + 1, true), { now, stale: true });
  assert.deepEqual(layerClock(now, now + LAYERS_STALE_MS + 1, false), { now, stale: false }, "a tab that slept has not failed to read");
  assert.deepEqual(layerClock(0, now, true), { now, stale: false }, "nothing read yet is not stale");
});

test("readings read again: a failure keeps the last ones for an hour, then says they could not be read", () => {
  const a = { samples: [] }, b = { samples: [1] }, node = { key: "k1", name: "N" }, min = 60_000;
  const first = mergeArchives({ archives: new Map(), readAt: new Map() }, [{ node, status: "fulfilled", archive: a }], now);
  assert.equal(first.archives.get("k1"), a);
  const failed = [{ node, status: "rejected", error: new Error("no") }];
  const soon = mergeArchives(first, failed, now + 20 * min);
  assert.equal(soon.archives.get("k1"), a); assert.equal(soon.failed.size, 0);
  const late = mergeArchives(soon, failed, now + 61 * min);
  assert.equal(late.archives.size, 0); assert.ok(late.failed.has("k1"));
  assert.equal(mergeArchives(soon, [{ node, status: "fulfilled", archive: b }], now + 61 * min).archives.get("k1"), b);
});
