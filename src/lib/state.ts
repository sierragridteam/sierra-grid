import { MESH_PAGES, viewAt, viewFor, type ViewId } from "../config/views.ts";
export const corridor = "ebbetts-pass";
export type Mode = "now" | "future" | "history";
export type State = {
  place: string;
  topic: ViewId;
  mode: Mode;
  from: string;
  to: string;
  node: string;
  compare: string;
  metric: string;
  record: string;
  layer: string;
  timeExplicit: boolean;
  eventStatus?: string;
  severity?: string;
  /** Search: the text in the box. */
  query?: string;
  /** Search: "" for the best of every kind, a kind listed in full, or the revision history. */
  searchKind?: "" | "EVENT" | "MESH_NODE" | "REVISIONS";
  revision?: string;
  browserPages?: number;
  autoSelect?: boolean;
  weatherLocation?: string;
  weatherCompare?: string;
  archiveSource?: string;
  archiveSearch?: string;
  /** Packets heard: the open packet's id (16 hex), when it was first heard, and the kind the list is filtered to. */
  packet?: string;
  packetAt?: string;
  packetKind?: "" | "ADVERT" | "CHANNEL_TEXT" | "CHANNEL_DATA" | "RADIO_CHECK";
  /** Packets heard: the period a reader opened from a chart (both or neither), and whether packets nobody can read are listed too. */
  packetsFrom?: string;
  packetsTo?: string;
  packetsAll?: boolean;
  /** Messages: the public channel the conversation is filtered to (`Public`, `#fire`), or "" for every channel. */
  channel?: string;
  /** What a gateway hears: the gateway radio the page is about (its public key), or "" for the list of gateways. */
  gateway?: string;
  /** Testing only: "live" shows the most recent wildfire, evacuation or shutoff as if active. */
  preview?: string;
};
const metrics = [
  "packetsReceivedPerMinute",
  "packetsSentPerMinute",
  "receiveErrorsPerMinute",
  "batteryVolts",
  "temperatureC",
  "humidity",
  "txQueueLen",
  "lastSnrDb",
];
const layers = [
  "ALL",
  "MESH",
  "WILDFIRE",
  "POWER",
  "ROAD_INCIDENT",
  "EVACUATION",
  "WEATHER_ALERT",
  "BURN_STATUS",
  "CHAIN_CONTROL",
  "ROAD_SEGMENT",
];
export function defaults(
  topic: ViewId,
  now = Date.now(),
): Pick<State, "mode" | "from" | "to"> {
  const view = viewFor(topic),
    future = view.defaultMode === "future";
  return {
    mode: view.defaultMode,
    from: new Date(future ? now : now - view.days * 86400000).toISOString(),
    to: new Date(future ? now + view.days * 86400000 : now).toISOString(),
  };
}
export function parseState(url: URL, now = Date.now()): State {
  const q = url.searchParams;
  let legacy: Record<string, unknown> = {};
  try {
    const value = JSON.parse(q.get("q") ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value))
      legacy = value;
  } catch {}
  const get = (key: string) =>
    q.get(key) ??
    (typeof legacy[key] === "string" ? (legacy[key] as string) : "");
  const topic =
    url.pathname === "/" && legacy.topic
      ? viewFor(String(legacy.topic)).id
      : viewAt(url.pathname).id;
  const base = defaults(topic, now),
    mode = get("mode");
  const from = Date.parse(get("from")),
    to = Date.parse(get("to"));
  // The pages under Mesh have no period of their own: they read the record as far back as it is kept, or the service's own window.
  const interval =
    !MESH_PAGES.includes(topic) &&
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    from < to &&
    to - from <= 366 * 86400000;
  const key = (s: string) => (/^[a-f0-9]{64}$/i.test(s) ? s.toLowerCase() : "");
  // A packet is named by its hash; `at` says which hearing of it, and is worth nothing without one.
  const packet = topic === "packets" && /^[a-f0-9]{16}$/i.test(get("packet")) ? get("packet").toLowerCase() : "";
  const packetAt = packet && /^\d{4}-\d\d-\d\dT[\d:.]{8,18}Z$/.test(get("at")) && Number.isFinite(Date.parse(get("at"))) ? get("at") : "";
  // The hours a cell of a chart opened. Whole and bounded, or not at all.
  const span = topic === "packets" && Number.isFinite(from) && Number.isFinite(to) && from < to && to - from <= 7 * 86400000;
  return {
    topic,
    packetsFrom: span ? new Date(from).toISOString() : "",
    packetsTo: span ? new Date(to).toISOString() : "",
    packetsAll: topic === "packets" && get("show") === "all",
    autoSelect: get("selection") !== "none",
    browserPages: Math.max(1, Math.min(20, Number(get("pages")) || 1)),
    eventStatus: ["current", "all", "ACTIVE", "SCHEDULED", "RESOLVED", "EXPIRED"].includes(get("status")) ? get("status") : "current",
    severity: ["INFO", "MINOR", "MODERATE", "SEVERE", "EXTREME"].includes(get("severity")) ? get("severity") : "",
    // The old single-page links kept their whole state as JSON in `q`: that is not search text.
    query: Object.keys(legacy).length ? "" : get("q").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200),
    searchKind: topic === "search" && ["EVENT", "MESH_NODE", "REVISIONS"].includes(get("kind")) ? get("kind") as "EVENT" | "MESH_NODE" | "REVISIONS" : "",
    revision: /^\d{1,12}$/.test(get("revision")) ? get("revision") : "",
    packet,
    packetAt,
    // A channel is a name the service lists; the page checks it against that list. Here it only has to look like one.
    channel: topic === "messages" && /^#?[\p{L}\p{N}][\p{L}\p{N}_-]{0,47}$/u.test(get("channel")) ? get("channel") : "",
    gateway: topic === "reach" ? key(get("gateway")) : "",
    packetKind: topic === "packets" && ["ADVERT", "CHANNEL_TEXT", "CHANNEL_DATA", "RADIO_CHECK"].includes(get("kind")) ? get("kind") as "ADVERT" | "CHANNEL_TEXT" | "CHANNEL_DATA" | "RADIO_CHECK" : "",
    archiveSource: /^[a-zA-Z0-9:_-]{1,80}$/.test(get("archiveSource"))
      ? get("archiveSource")
      : "",
    archiveSearch: get("archiveSearch")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 120),
    preview: get("preview") === "live" ? "live" : "",
    weatherLocation: /^[a-zA-Z0-9:_-]{1,120}$/.test(get("weatherLocation"))
      ? get("weatherLocation")
      : "",
    weatherCompare: /^[a-zA-Z0-9:_-]{1,120}$/.test(get("weatherCompare"))
      ? get("weatherCompare")
      : "",
    place: corridor,
    ...base,
    ...(interval
      ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() }
      : {}),
    mode:
      interval && ["now", "future", "history"].includes(mode)
        ? (mode as Mode)
        : base.mode,
    timeExplicit: interval && (get("time") === "fixed" || !!legacy.mode),
    node: key(get("node")),
    compare: key(get("compare")),
    metric: metrics.includes(get("metric")) ? get("metric") : "batteryVolts",
    record: get("record").slice(0, 200),
    layer: layers.includes(get("layer"))
      ? get("layer")
      : ["changes", "events"].includes(topic)
        ? "ALL"
        : "WILDFIRE",
  };
}
export function changeView(
  state: State,
  topic: ViewId,
  now = Date.now(),
): State {
  return {
    ...state,
    topic,
    record: "",
    revision: "",
    browserPages: 1,
    autoSelect: true,
    ...(topic !== state.topic ? { packet: "", packetAt: "", packetKind: "" as const, packetsFrom: "", packetsTo: "", packetsAll: false, channel: "", gateway: "", query: "", searchKind: "" as const, preview: "", archiveSource: "", archiveSearch: "", eventStatus: "current", severity: "", layer: "ALL" } : {}),
    ...(!state.timeExplicit ? defaults(topic, now) : {}),
  };
}
export function stateUrl(state: State): string {
  // Only state that differs from what the destination would choose by itself
  // goes into the URL; a shared link should read as the view it opens.
  const q = new URLSearchParams();
  if (state.timeExplicit) {
    q.set("mode", state.mode);
    q.set("from", state.from);
    q.set("to", state.to);
  }
  if (state.metric && state.metric !== "batteryVolts") q.set("metric", state.metric);
  if (["events", "changes"].includes(state.topic) && state.layer && state.layer !== "ALL") q.set("layer", state.layer);
  if (state.autoSelect === false) q.set("selection", "none");
  // Search pages only a full list; its best-of view has none.
  if (state.browserPages && state.browserPages > 1 && (state.topic !== "search" || (state.searchKind && state.query))) q.set("pages", String(state.browserPages));
  if (state.eventStatus && state.eventStatus !== "current") q.set("status", state.eventStatus);
  // Text belongs to Search alone: no other page's link carries it.
  if (state.query && state.topic === "search") q.set("q", state.query);
  if (state.searchKind && state.query && state.topic === "search") q.set("kind", state.searchKind);
  if (state.timeExplicit) q.set("time", "fixed");
  if (state.topic === "messages" && state.channel) q.set("channel", state.channel);
  if (state.topic === "reach" && state.gateway) q.set("gateway", state.gateway);
  if (state.topic === "packets") {
    if (state.packetsFrom && state.packetsTo) { q.set("from", state.packetsFrom); q.set("to", state.packetsTo); }
    if (state.packetsAll) q.set("show", "all");
    if (state.packetKind) q.set("kind", state.packetKind);
    if (state.packet) { q.set("packet", state.packet); if (state.packetAt) q.set("at", state.packetAt); }
  }
  for (const k of [
    "node",
    "compare",
    "record",
    "severity",
    "revision",
    "weatherLocation",
    "weatherCompare",
    "archiveSource",
    "archiveSearch",
  ] as const)
    if (state[k] && !(k.startsWith("weather") && !["discover", "weather"].includes(state.topic))
      // A chosen node means nothing to the conversation, the packet list or a gateway's page.
      && !((k === "node" || k === "compare") && ["messages", "packets", "reach"].includes(state.topic))) q.set(k, state[k]);
  if (state.preview === "live" && ["WILDFIRE", "POWER"].includes(state.topic)) q.set("preview", "live");
  const query = q.toString();
  return viewFor(state.topic).path + (query ? "?" + query : "");
}

/** The page of one radio. Every link to a node goes here: there is one page per radio. */
export const nodeUrl = (state: State, key: string) =>
  stateUrl({ ...changeView({ ...state, timeExplicit: false }, "node"), node: key.replace(/^meshcore:/i, "").toLowerCase(), compare: "" });
/** Where a saved record opens: a radio on its own page, everything else in Events. An old revision of a radio is a record like any other. */
export const recordUrl = (state: State, id: string, revision = "") =>
  /^meshcore:[a-f0-9]{64}$/i.test(id) && !revision
    ? nodeUrl(state, id)
    : stateUrl({ ...changeView({ ...state, timeExplicit: false }, "events"), layer: "ALL", eventStatus: "all", record: id, revision });
/** The packets the gateways heard in a period. */
export const packetsUrl = (state: State, from?: number, to?: number) =>
  stateUrl({ ...changeView({ ...state, timeExplicit: false }, "packets"), node: "", compare: "",
    ...(from !== undefined && to !== undefined ? { packetsFrom: new Date(from).toISOString(), packetsTo: new Date(to).toISOString() } : {}) });
