import { test } from "node:test";
import assert from "node:assert/strict";
import { parseState, changeView, stateUrl, nodeUrl, packetsUrl, recordUrl } from "../src/lib/state.ts";
const now = Date.parse("2026-11-08T12:00:00Z");
test("domain defaults differ until a user chooses an explicit interval", () => {
  const roads = parseState(new URL("https://grid.test/roads/"), now);
  assert.equal(roads.mode, "now");
  assert.equal(changeView(roads, "changes", now).mode, "history");
  assert.equal(changeView(roads, "weather", now).mode, "future");
  const pinned = {
    ...roads,
    timeExplicit: true,
    node: "a".repeat(64),
    compare: "b".repeat(64),
  };
  const next = changeView(pinned, "WILDFIRE", now + 1000);
  assert.equal(next.mode, "now");
  assert.equal(next.from, pinned.from);
  assert.equal(next.to, pinned.to);
  assert.equal(next.node, pinned.node);
  assert.equal(next.compare, pinned.compare);
});
test("shared URLs roundtrip selected population, interval, mode and source record", () => {
  const state = {
    ...parseState(new URL("https://grid.test/mesh/"), now),
    timeExplicit: true,
    mode: "history",
    node: "a".repeat(64),
    compare: "b".repeat(64),
    record: "calfire:with:colons",
  };
  assert.deepEqual(
    parseState(new URL(stateUrl(state), "https://grid.test"), now),
    state,
  );
});
test("the weather town travels only on the pages that use it", () => {
  const weather = { ...parseState(new URL("https://grid.test/weather/"), now), weatherLocation: "arnold" };
  assert.equal(parseState(new URL(stateUrl(weather), "https://grid.test"), now).weatherLocation, "arnold");
  assert.equal(new URL(stateUrl({ ...weather, topic: "sources" }), "https://grid.test").search, "");
  assert.equal(new URL(stateUrl({ ...weather, topic: "roads" }), "https://grid.test").searchParams.has("weatherLocation"), false);
});
test("URLs carry only state that differs from the destination's own defaults", () => {
  const overview = parseState(new URL("https://grid.test/"), now);
  assert.equal(stateUrl(overview), "/");
  assert.equal(stateUrl({ ...overview, weatherLocation: "arnold" }), "/?weatherLocation=arnold");
  const events = { ...parseState(new URL("https://grid.test/events/"), now), layer: "POWER" };
  assert.equal(stateUrl(events), "/events/?layer=POWER");
  assert.equal(parseState(new URL(stateUrl(events), "https://grid.test"), now).layer, "POWER");
  // A non-explicit lens is recomputed on arrival, so it is not written down.
  assert.equal(new URL(stateUrl(changeView(events, "mesh", now)), "https://grid.test").search, "");
});
test("malformed state cannot inject arbitrary keys or produce invalid dates/metric", () => {
  const state = parseState(
    new URL(
      "https://grid.test/mesh/?from=invalid&to=oops&metric=__proto__&node=bad&place=%22%3E",
    ),
    now,
  );
  assert.equal(state.metric, "batteryVolts");
  assert.equal(state.node, "");
  assert.equal(state.place, "ebbetts-pass");
  assert.ok(Number.isFinite(Date.parse(state.from)));
  assert.doesNotThrow(() =>
    parseState(new URL("https://grid.test/?q=%7Bbroken"), now),
  );
});
test("legacy B query links retain their explicit historical intent", () => {
  const q = encodeURIComponent(
    JSON.stringify({
      topic: "weather",
      mode: "history",
      from: "2026-10-01T00:00:00Z",
      to: "2026-10-02T00:00:00Z",
    }),
  );
  const state = parseState(new URL("https://grid.test/?q=" + q), now);
  assert.equal(state.topic, "weather");
  assert.equal(state.mode, "history");
  assert.equal(state.timeExplicit, true);
});

test("Grid always queries the corridor and removes arbitrary API place scope from shared links", () => {
  const state = parseState(
    new URL("https://grid.test/roads/?place=calaveras-county"),
    now,
  );
  assert.equal(state.place, "ebbetts-pass");
  assert.equal(
    new URL(stateUrl(state), "https://grid.test").searchParams.has("place"),
    false,
  );
});

test("search keeps its text and, with text, the kind listed in full", () => {
  const listed = parseState(new URL("https://grid.test/search/?q=hwy+4&kind=EVENT&pages=2"), now);
  assert.equal(listed.query, "hwy 4");
  assert.equal(listed.searchKind, "EVENT");
  assert.equal(stateUrl(listed), "/search/?pages=2&q=hwy+4&kind=EVENT");
  assert.equal(parseState(new URL("https://grid.test/search/?q=x&kind=REVISIONS"), now).searchKind, "REVISIONS");
  // A kind Grid cannot list, or a kind on another page, is dropped.
  assert.equal(parseState(new URL("https://grid.test/search/?q=x&kind=ROAD"), now).searchKind, "");
  assert.equal(parseState(new URL("https://grid.test/events/?kind=EVENT"), now).searchKind, "");
  // Without text there is nothing to list, and the best-of view has no pages.
  assert.equal(stateUrl({ ...listed, query: "" }), "/search/");
  assert.equal(stateUrl({ ...listed, searchKind: "" }), "/search/?q=hwy+4");
  // Leaving Search leaves the text behind: the sidebar's Events link is plain Events.
  assert.equal(stateUrl(changeView(listed, "events", now)), "/events/");
  assert.equal(stateUrl(changeView(listed, "roads", now)), "/roads/");
});

test("an old single-page link's JSON state is not search text", () => {
  const q = encodeURIComponent(JSON.stringify({ topic: "events" }));
  assert.equal(parseState(new URL("https://grid.test/?q=" + q), now).query, "");
});

test("Packets heard keeps the open packet, its time and the kind in the address, validated", () => {
  const at = (search) => parseState(new URL("https://grid.test/mesh/packets/" + search));
  const open = at("?packet=33A3B8E10C53B900&at=2026-12-10T19:53:39.039Z&kind=CHANNEL_TEXT");
  assert.deepEqual([open.topic, open.packet, open.packetAt, open.packetKind], ["packets", "33a3b8e10c53b900", "2026-12-10T19:53:39.039Z", "CHANNEL_TEXT"]);
  assert.equal(stateUrl(open), "/mesh/packets/?kind=CHANNEL_TEXT&packet=33a3b8e10c53b900&at=2026-12-10T19%3A53%3A39.039Z");
  // Malformed values fall away; a time without a packet names nothing.
  const bad = at("?packet=../etc&at=yesterday&kind=EVERYTHING");
  assert.deepEqual([bad.packet, bad.packetAt, bad.packetKind], ["", "", ""]);
  assert.equal(at("?at=2026-12-10T19:53:39.039Z").packetAt, "");
  assert.equal(at("?packet=33a3b8e10c53b900&at=<script>").packetAt, "");
  assert.equal(stateUrl(bad), "/mesh/packets/");
  // Another page does not read or carry a packet.
  assert.equal(parseState(new URL("https://grid.test/mesh/?packet=33a3b8e10c53b900&kind=ADVERT")).packet, "");
  assert.equal(stateUrl(changeView(open, "mesh")), "/mesh/");
  // The hours a chart's cell opened are kept, whole and bounded, and are not a history period: no period control mounts.
  const dated = at("?mode=history&time=fixed&from=2026-11-01T00:00:00.000Z&to=2026-11-02T00:00:00.000Z");
  assert.deepEqual([dated.mode, dated.timeExplicit, stateUrl(dated)], ["now", false, "/mesh/packets/?from=2026-11-01T00%3A00%3A00.000Z&to=2026-11-02T00%3A00%3A00.000Z"]);
  for (const bad of ["?from=2026-11-01T00:00:00Z", "?from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z", "?from=2026-10-01T00:00:00Z&to=2026-11-01T00:00:00Z", "?from=x&to=y"])
    assert.equal(stateUrl(at(bad)), "/mesh/packets/", bad);
  // There is nothing held back to ask for: an old "show all" link is the list.
  assert.equal(stateUrl(at("?show=all")), "/mesh/packets/");
  assert.equal(stateUrl(changeView(dated, "mesh")), "/mesh/");
});

test("every link to a radio is its own page; an old revision of one is still a saved record", () => {
  const s = parseState(new URL("https://grid.test/mesh/")), key = "ab".repeat(32);
  assert.equal(nodeUrl(s, "meshcore:" + key.toUpperCase()), "/mesh/node/?node=" + key);
  assert.equal(recordUrl(s, "meshcore:" + key), "/mesh/node/?node=" + key);
  assert.match(recordUrl(s, "meshcore:" + key, "4"), /^\/events\/\?.*record=meshcore%3A.*revision=4/);
  assert.match(recordUrl(s, "pge:1"), /^\/events\/\?.*record=pge%3A1/);
  assert.equal(packetsUrl(s, Date.parse("2026-12-21T21:00:00Z"), Date.parse("2026-12-21T22:00:00Z")), "/mesh/packets/?from=2026-12-21T21%3A00%3A00.000Z&to=2026-12-21T22%3A00%3A00.000Z");
});

test("Messages keeps its channel in the address, and What a gateway hears its gateway; neither has a period", () => {
  const at = (path, search) => parseState(new URL("https://grid.test" + path + search));
  const fire = at("/mesh/messages/", "?channel=%23fire");
  assert.deepEqual([fire.topic, fire.channel], ["messages", "#fire"]);
  assert.equal(stateUrl(fire), "/mesh/messages/?channel=%23fire");
  assert.equal(at("/mesh/messages/", "?channel=Public").channel, "Public");
  // What does not look like a channel falls away, and no other page reads one.
  for (const bad of ["%3Cscript%3E", "a%20b", "%23", "%23fire%26x"]) assert.equal(at("/mesh/messages/", "?channel=" + bad).channel, "", bad);
  assert.equal(at("/mesh/packets/", "?channel=Public").channel, "");
  assert.equal(stateUrl(changeView(fire, "packets")), "/mesh/packets/");
  // What a gateway hears is about one gateway, by its key; no other page reads one, and it does not follow to another page.
  const key = "ab".repeat(32);
  const reach = at("/mesh/reach/", "?gateway=" + key.toUpperCase());
  assert.deepEqual([reach.topic, reach.gateway], ["reach", key]);
  assert.equal(stateUrl(reach), "/mesh/reach/?gateway=" + key);
  assert.equal(stateUrl(changeView(reach, "messages")), "/mesh/messages/");
  assert.equal(stateUrl(changeView(reach, "mesh")), "/mesh/");
  assert.equal(at("/mesh/reach/", "?gateway=nonsense").gateway, "");
  assert.equal(at("/mesh/", "?gateway=" + key).gateway, "");
  // An old link to a node's reach still reads its node (the page sends it to the node's report), and the page's own links never carry one.
  const old = at("/mesh/reach/", "?node=" + key.toUpperCase());
  assert.equal(old.node, key);
  assert.equal(stateUrl(old), "/mesh/reach/");
  for (const path of ["/mesh/messages/", "/mesh/reach/"]) {
    const dated = at(path, "?mode=history&time=fixed&from=2026-11-01T00:00:00.000Z&to=2026-11-02T00:00:00.000Z");
    assert.deepEqual([dated.mode, dated.timeExplicit, stateUrl(dated)], ["now", false, path]);
  }
});
