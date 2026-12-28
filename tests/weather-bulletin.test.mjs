import { test } from "node:test";
import assert from "node:assert/strict";
import { readBulletin } from "../src/lib/weather-bulletin.ts";
import { reportProfile } from "../src/lib/report-profile.ts";
import { reportFeedProps } from "../src/lib/event-model.ts";

// As issued by NWS Sacramento on Dec 27, 2026: one bulletin for two products.
const both = `* WHAT...For the Winter Weather Advisory, snow expected. Total snow
accumulations up to 12 inches. Winds gusting as high as 45 mph. For
the Winter Storm Watch, heavy snow possible. Total snow
accumulations up to 8 feet possible for elevations above 5000 feet,
up to 11 feet over the higher peaks. Minor accumulations up to 8
inches possible down to 4000 feet. Winds could gust as high as 75
mph.

* WHERE...Northern Sierra above 5000 feet

* WHEN...For the Winter Weather Advisory, from 10 AM Monday to 4 AM
PST Tuesday. For the Winter Storm Watch, from late Monday night
through late Friday night.

* IMPACTS...Travel could be very difficult to impossible.

* ADDITIONAL DETAILS...Periods of  snowfall rates 1 to 2 inches
per hour at times.`;
const part = (b, label) => b.parts.find((p) => p.label === label)?.paragraphs;
const what = (text, product = "Winter Storm Warning") => readBulletin(`* WHAT...${text}`, product);

test("a bulletin for two products is read for the one being shown, and keeps the other", () => {
  const watch = readBulletin(both, "Winter Storm Watch", "Check the latest road conditions from Caltrans online at\nquickmap.dot.ca.gov or dial 5 1 1.");
  assert.deepEqual(watch.parts.map((p) => p.label), ["What", "Where", "When", "Impacts", "Details", "Also: Winter Weather Advisory", "What to do"]);
  assert.match(part(watch, "What")[0], /^Heavy snow possible\. Total snow accumulations up to 8 feet/);
  assert.deepEqual(part(watch, "When"), ["From late Monday night through late Friday night."]);
  assert.deepEqual(part(watch, "Also: Winter Weather Advisory"), ["Snow expected. Total snow accumulations up to 12 inches. Winds gusting as high as 45 mph.", "From 10 AM Monday to 4 AM PST Tuesday."]);
  assert.deepEqual(part(watch, "Details"), ["Periods of snowfall rates 1 to 2 inches per hour at times."]);
  assert.deepEqual(watch.snow, { value: "Up to 8 ft", sub: "possible above 5,000 ft; locally up to 11 ft" });
  assert.deepEqual(watch.gusts, { value: "Up to 75 mph", sub: "possible" });
  const advisory = readBulletin(both, "Winter Weather Advisory");
  assert.equal(advisory.snow.value, "Up to 12 in");
  assert.equal(advisory.gusts.value, "Up to 45 mph");
  // A bulletin that names only other products is left whole.
  assert.match(part(readBulletin(both, "Blizzard Warning"), "What")[0], /^For the Winter Weather Advisory/);
});

test("snow amounts are the ones stated, with their elevation and any larger one", () => {
  assert.deepEqual(what("Heavy snow. For the Sierra and southern Cascades, additional snow accumulations of 1 to 2 feet above 5000' and up to\n8\" between 4000 to 5000 feet. Minor accumulations possible down to 3500 ft.").snow, { value: "1 to 2 ft", sub: "additional above 5,000 ft" });
  assert.deepEqual(what("Total snow accumulations between 2 and 10 inches above 3500 feet. 10 to 20 inches above 5000 feet, with over 2 feet at the higher peaks.").snow, { value: "2 to 10 in", sub: "above 3,500 ft; locally over 2 ft" });
  assert.equal(what("Snow accumulations of 6 inches to 2 feet.").snow.value, "6 in to 2 ft");
  assert.equal(what("Snow accumulations up to a foot.").snow.value, "Up to 1 ft");
  for (const none of ["Heavy snow above 5000 feet.", "Snow accumulations of one to two feet.", "Flooding caused by excessive rainfall is possible.", "Ice accumulations up to 1 inch."])
    assert.equal(what(none).snow, undefined, none);
});

test("lists stay lists, broken words close up, and other text yields no parts", () => {
  const flood = readBulletin("* IMPACTS...Rivers and other low-\nlying locations.\n\n* ADDITIONAL DETAILS...\n- Heavy rain from\nTuesday.\n- http://www.weather.gov/safety/flood", "Flood Watch");
  assert.deepEqual(part(flood, "Impacts"), ["Rivers and other low-lying locations."]);
  assert.deepEqual(flood.parts[1], { label: "Details", paragraphs: ["Heavy rain from Tuesday.", "http://www.weather.gov/safety/flood"], list: true });
  assert.deepEqual(readBulletin("Widespread snowfall has moved out.", "Winter Storm Warning").parts, []);
  assert.deepEqual(readBulletin("", "Winter Storm Warning").parts, []);
});

const alert = { id: "wx:1", layer: "WEATHER_ALERT", headline: "Winter Storm Watch", category: "Winter Storm Watch", status: "SCHEDULED", severity: "SEVERE", areaLabel: "", description: both,
  effective: "2026-12-29T12:00:00Z", expires: "2027-01-02T12:00:00Z", ingestedAt: "2026-12-27T19:23:53Z", revision: "1", provenance: { attribution: "NOAA" },
  weatherAlert: { nwsSeverity: "Severe", certainty: "Possible", urgency: "Future", instruction: "", zones: ["CAZ139"] } };
const before = Date.parse("2026-12-28T12:00:00Z");
const tile = (p, label) => p.stats.find((s) => s.label === label);

test("a notice to come says when it starts, not its urgency", () => {
  const p = reportProfile(alert, [], before);
  assert.deepEqual(p.stats.map((s) => s.label), ["Starts", "Ends", "Snow", "Wind gusts", "NWS severity", "Certainty"]);
  assert.deepEqual(tile(p, "Starts"), { label: "Starts", value: "Tue 04:00 PT", sub: "Dec 29 · in 24 h" });
  assert.equal(p.when, "Starts Tue, Dec 29, 04:00 PT");
  assert.deepEqual(p.timeline.map((m) => m.label), ["First saved by Grid", "Now", "Starts", "Ends"]);
  assert.match(reportFeedProps(alert, "#").when, /^Dec 29, 04:00 PT – Jan 2.*, 04:00 PT$/);
});

test("a notice under way, ended or withdrawn says so", () => {
  const during = reportProfile({ ...alert, status: "ACTIVE" }, [], Date.parse("2026-12-29T15:00:00Z"));
  assert.equal(tile(during, "Started").sub, "Dec 29 · 3 h ago");
  assert.equal(during.when, "In effect since Tue, Dec 29, 04:00 PT");
  const ended = reportProfile({ ...alert, status: "ACTIVE" }, [], Date.parse("2027-01-02T13:00:00Z"));
  assert.equal(ended.when, "Ended Sat, Jan 2, 04:00 PT");
  // Replaced before it began: its planned times stand, with nothing counting down to them.
  const replaced = reportProfile({ ...alert, status: "RESOLVED" }, [], before);
  assert.equal(replaced.when, "No longer in effect");
  assert.equal(tile(replaced, "Starts").sub, "Dec 29");
});
