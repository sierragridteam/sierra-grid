import assert from "node:assert/strict";
import test from "node:test";
import { against, countedHours, gatewayRhythm, joinHours, meshTitle, periodTitle, streamRhythm, weekGrid, cellTime, spans } from "../src/lib/mesh-rhythm.ts";

const H = 3_600_000, T0 = Date.parse("2026-12-21T08:00:00Z"); // midnight in Pacific time
const hours = [0, 1, 2, 3].map((i) => T0 + i * H);
const bucket = (i, distinctPackets, hoursCounted = 1) => ({ start: new Date(T0 + i * H).toISOString(), hoursCounted, distinctPackets });

test("an hour without a record is not listening, an hour with none heard is quiet, and one not added up yet is neither", () => {
  const r = gatewayRhythm({ id: "a", name: "A", buckets: [bucket(0, 120), bucket(1, 0)] }, hours, T0 + 3 * H);
  assert.deepEqual(r.values, [2, 0, null, null]);
  assert.deepEqual(r.off, [false, false, true, false]);
});
test("all gateways together: listening when any of them was", () => {
  const a = (i, receivers, floodPackets) => ({ start: new Date(T0 + i * H).toISOString(), hours: 1, receivers, floodPackets });
  const r = streamRhythm([a(0, 1, 60), a(1, 0, 0)], hours, T0 + 4 * H);
  assert.deepEqual(r, { values: [1, null, null, null], off: [false, true, true, true] });
});
test("joined hours are the mean of what was recorded, and off only when every one was", () => {
  assert.deepEqual(joinHours({ values: [2, null, null, null], off: [false, true, true, true] }, spans(hours, 2)), { values: [2, null], off: [false, true] });
});
test("a week is a row a Pacific day, newest first, blank outside the period", () => {
  const span = Array.from({ length: 30 }, (_, i) => T0 + i * H);
  const rows = weekGrid(span, { values: span.map((_, i) => i), off: span.map(() => false) });
  assert.deepEqual(rows.map((r) => r.label), ["Tue, Dec 22", "Mon, Dec 21"]);
  assert.equal(rows[1].values[0], 0); assert.equal(rows[0].values[5], 29);
  assert.equal(rows[0].values[6], undefined); assert.equal(rows[0].hours[6], undefined);
  const wide = weekGrid(span, { values: span.map((_, i) => i), off: span.map(() => false) }, 3);
  assert.deepEqual([wide[1].values.length, wide[1].values[0], wide[1].hours[0], wide[1].ends[0]], [8, 1, T0, T0 + 3 * H]);
});
test("the hour that repeats when clocks go back is one cell that covers both", () => {
  const start = Date.parse("2026-11-01T07:00:00Z"), span = Array.from({ length: 25 }, (_, i) => start + i * H);
  const [row, ...more] = weekGrid(span, { values: span.map(() => 1), off: span.map(() => false) });
  assert.equal(more.length, 0);
  assert.equal(row.ends[1] - row.hours[1], 2 * H);
  assert.ok(row.values.every((v) => v === 1));
});
test("usual is only said with a day on record", () => {
  assert.match(against([5, 5, 5]).text, /too little/);
  assert.match(against([...Array(30).fill(6), 12]).text, /^busier than usual \(6\/min\)/);
  assert.match(against([...Array(30).fill(6), 2, null]).text, /^quieter than/);
  assert.equal(against([null]).text, "");
});
test("words", () => {
  assert.equal(meshTitle(9, 13), "9 of 13 nodes active in the last hour");
  assert.equal(meshTitle(0, 0), "Mesh network");
  assert.equal(periodTitle(T0, T0 + H), "Monday 00:00 to 01:00");
  const h = countedHours(T0 + 90 * 60_000, 1);
  assert.deepEqual([h.length, h.at(-1)], [24, T0]);
  assert.deepEqual(countedHours(NaN), []);
});

test("a strip's cell names its day and the hours it holds", () => {
  const at = Date.parse("2026-12-22T22:00:00Z");
  assert.equal(cellTime(at, at + H), "Tue, Dec 22 14:00 PT");
  assert.equal(cellTime(at + 4 * H, at + 10 * H), "Tue, Dec 22 18:00 to 24:00 PT");
});
test("joined hours stand on the day's own blocks as the week moves on, and the newest ends where the count does", () => {
  const week = (first, n) => spans(Array.from({ length: n }, (_, i) => T0 + (first + i) * H), 6).map((s) => [(s.from - T0) / H, (s.to - T0) / H]);
  assert.deepEqual(week(4, 16), [[4, 6], [6, 12], [12, 18], [18, 20]]);
  // An hour later the blocks between are the same ones; the first has lost an hour and the last gained one.
  assert.deepEqual(week(5, 16), [[5, 6], [6, 12], [12, 18], [18, 21]]);
  // The night the clocks go back: midnight to 06:00 is seven hours long, and one block.
  const back = Date.parse("2026-11-01T07:00:00Z");
  assert.deepEqual(spans(Array.from({ length: 8 }, (_, i) => back + i * H), 6).map((s) => s.at.length), [7, 1]);
});
