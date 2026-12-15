import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_LOADS_MAX, autoLoad } from "../src/lib/auto-load.ts";

test("nothing is read by itself while the list is not shown", () => {
  const auto = autoLoad();
  for (let i = 0; i < 100; i++) assert.equal(auto.take(false, false), false);
  assert.equal(auto.spent, false, "a refusal is not a read");
  assert.equal(auto.take(true, false), true, "a click is the reader asking");
});

test("pages read in a row without the reader scrolling are bounded; a scroll or a click goes on", () => {
  const auto = autoLoad();
  let read = 0;
  for (let i = 0; i < 100; i++) if (auto.take(false, true)) read++;
  assert.equal(read, AUTO_LOADS_MAX);
  assert.equal(auto.spent, true);
  assert.equal(auto.scrolled(), true, "it had stopped");
  assert.equal(auto.spent, false);
  assert.equal(auto.take(false, true), true);
  assert.equal(auto.scrolled(), false, "it had not stopped");
  for (let i = 0; i < AUTO_LOADS_MAX; i++) auto.take(false, true);
  assert.equal(auto.take(false, true), false);
  assert.equal(auto.take(true, true), true);
  assert.equal(auto.take(false, true), true, "a click starts the count again");
});
