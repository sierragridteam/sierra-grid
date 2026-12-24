/**
 * The Mesh page: is it real, how big is it, how active is it. A live map with
 * the packets arriving beside it, then every radio's last seven days as one
 * pattern, a row a radio. Nothing here is a dead end: a figure, a row, a cell,
 * a dot and a packet each open what is behind them. The words and the patterns
 * are decided in `mesh-rhythm.ts` and `mesh-fleet.ts`.
 */
import { viewFor } from "../../config/views";
import { nodeUrl, packetsUrl, stateUrl, changeView } from "../state";
import type { Context } from "../context";
import { pageHero } from "../hero";
import { data } from "../context";
import { fmt } from "../render";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { card, heatmap, moreLink, segmented, stat } from "@sierragridteam/design-system/lib/ui";
import { createGeoMap, type SierraGeoMap } from "@sierragridteam/design-system/lib/geo-map";
import type { V1MeshTelemetryArchive } from "@sierragridteam/sdk";
import { loadFleetArchives, mergeArchives } from "../fleet";
import { telemetrySeries, type TelemetryMetric } from "../mesh-telemetry";
import {
  ageText, attention, errorRateRows, heatmapRows, hourBuckets, lastActive, linkedToday, linkLook,
  layerClock, nodeTone, readLayers, type MeshLink, type MeshNode,
} from "../mesh-fleet";
import { regionTimeZone } from "../time";
import { nodeKey } from "../mesh-reach";
import { packetKey, reporting, reportingAsRead, type Delivery, type Packet } from "../mesh-packets";
import { nameText } from "../mesh-messages";
import { against, cellTime, countedHours, gatewayRhythm, joinHours, spans, meshTitle, type HourlyDelivery, type Rhythm } from "../mesh-rhythm";
import { packetItem, packetsThen } from "../mesh-parts";

const HOUR = 3_600_000, DAYS = 7, REFRESH_MS = 60_000, ARRIVING_MS = 30_000, ARRIVING_SHOWN = 9;
/** A phone has no room for a column an hour: six hours to a cell there. */
const NARROW_HOURS = 6;
const ms = (v?: string | null) => (v ? Date.parse(v) : NaN);
type Pattern = "activity" | "battery" | "signal" | "errors";
const patterns: { id: Pattern; label: string; unit: string; decimals: number; color: "glacier" | "lake" | "pine" | "manzanita"; legend: [string, string] }[] = [
  { id: "activity", label: "Activity", unit: "/min", decimals: 0, color: "glacier", legend: ["quiet", "busy"] },
  { id: "battery", label: "Battery", unit: "V", decimals: 2, color: "pine", legend: ["low", "full"] },
  { id: "signal", label: "Signal", unit: "dB", decimals: 0, color: "lake", legend: ["weak", "strong"] },
  { id: "errors", label: "Errors", unit: "%", decimals: 0, color: "manzanita", legend: ["clean", "noisy"] },
];

type State = {
  nodes: MeshNode[]; links: MeshLink[]; generatedAt: number; error: string;
  archives: Map<string, V1MeshTelemetryArchive>; archivesLoading: boolean;
  /** Nodes whose readings could not be loaded: not the same as nodes without any. */
  archivesFailed: Set<string>;
  /** When the layers were last read; `now` stops there once refreshes fail (`layerClock`). */
  readAt: number; stale: boolean; sourceStale: boolean;
  delivery: HourlyDelivery & Delivery | null; deliveryFailed: boolean;
  /** Where the hours asked for start: an hour before it was not asked about, so it is not drawn. */
  deliveryFrom: number; deliveryAt: number;
  /** The newest packets, newest first. */
  arriving: Packet[]; arrivingState: "loading" | "ready" | "failed"; arrivingAt: number;
  pattern: Pattern;
  /** The hour selected in the week: whose, and when (the last hour of a joined cell). Kept when the measurement changes: the same hour, read another way. */
  cell?: { key: string; at: number };
  narrow: boolean; now: number;
};

export async function mountNetwork(ctx: Context) {
  const { client, state, $, signal } = ctx;
  const href = (key: string) => nodeUrl(state, key), nodes = viewFor("node").path;
  const phone = matchMedia("(max-width: 700px)");
  const store = createStore<State>({ nodes: [], links: [], generatedAt: 0, error: "", archives: new Map(), archivesLoading: true, archivesFailed: new Set(), readAt: 0, stale: false, sourceStale: false, delivery: null, deliveryFailed: false, deliveryFrom: 0, deliveryAt: 0, arriving: [], arrivingState: "loading", arrivingAt: 0, pattern: "activity", narrow: phone.matches, now: Date.now() });
  phone.addEventListener("change", () => store.set({ narrow: phone.matches }), { signal });

  const tick = () => { const c = layerClock(store.get().readAt, Date.now(), failing); store.set(c); };
  let askedWeek = false, failing = false, weekAt = new Map<string, number>();
  async function loadLayers() {
    const [nodeLayer, linkLayer] = await Promise.allSettled([data(client.getMapLayer(state.place, "mesh_node")), data(client.getMapLayer(state.place, "mesh_link"))]);
    if (signal.aborted) return;
    failing = nodeLayer.status === "rejected";
    if (nodeLayer.status === "rejected") { if (!store.get().nodes.length) store.set({ error: "Mesh nodes could not load." }); return; }
    const got = readLayers(nodeLayer.value, linkLayer.status === "fulfilled" ? linkLayer.value : null), had = store.get(), known = new Set(got.nodes.map((n) => n.key));
    // The nodes beyond are named by the links: links kept from before keep theirs.
    const kept = linkLayer.status === "rejected", links = kept ? had.links : got.links, nodes = kept ? [...got.nodes, ...had.nodes.filter((n) => !n.inRegion && !known.has(n.key))] : got.nodes;
    store.set({ nodes, links, generatedAt: ms(nodeLayer.value.metadata.generatedAt), readAt: Date.now(), stale: false, sourceStale: nodeLayer.value.metadata.sourceStatus !== "OK", error: linkLayer.status === "rejected" ? (links.length ? "Newer connections could not load; the last ones read are shown." : "Connections could not load; nodes are shown.") : "", now: Date.now() });
    if (!askedWeek) { askedWeek = true; loadWeek(); }
  }
  // A week of readings per monitored radio, after the map.
  function loadWeek() {
    const monitored = store.get().nodes.filter((n) => n.inRegion && n.admin);
    const to = new Date(), from = new Date(to.getTime() - DAYS * 24 * HOUR);
    void loadFleetArchives(monitored.map((n) => ({ key: n.key, name: n.name })), (node) => data(client.getMeshTelemetry({ node: node.key, from: from.toISOString(), to: to.toISOString() })))
      .then((results) => {
        if (signal.aborted) return;
        const week = mergeArchives({ archives: store.get().archives, readAt: weekAt }, results, Date.now());
        weekAt = week.readAt;
        store.set({ archives: week.archives, archivesFailed: week.failed, archivesLoading: false });
      });
  }
  async function loadDelivery() {
    const to = Math.floor(Date.now() / HOUR) * HOUR;
    try {
      const d = await data(client.getMeshDelivery({ bucket: "HOUR", from: new Date(to - DAYS * 24 * HOUR).toISOString(), to: new Date(to).toISOString() }, { signal }));
      if (!signal.aborted) store.set({ delivery: d as unknown as HourlyDelivery & Delivery, deliveryFailed: false, deliveryFrom: to - DAYS * 24 * HOUR, deliveryAt: Date.now() });
    } catch { if (!signal.aborted && !store.get().delivery) store.set({ deliveryFailed: true }); }
  }
  async function loadArriving() {
    try {
      const r = await data(client.listMeshPackets({ limit: ARRIVING_SHOWN }, { signal }));
      if (!signal.aborted) store.set({ arriving: r.packets as Packet[], arrivingState: "ready", arrivingAt: Date.now() });
    } catch { if (!signal.aborted) store.set({ arrivingState: "failed" }); }
  }

  $("content").innerHTML = `<div id="mesh-page"></div>`;
  let map: SierraGeoMap | undefined;
  region($("mesh-page"), store, (s) => {
    const regional = s.nodes.filter((n) => n.inRegion), keys = new Set(regional.map((n) => n.key));
    const touching = s.links.filter((l) => keys.has(l.a) || keys.has(l.b));
    const beyond = new Set(touching.flatMap((l) => [l.a, l.b]).filter((k) => !keys.has(k)));
    const live = regional.filter((n) => { const t = lastActive(n, s.now); return t !== undefined && s.now - t <= HOUR; });
    const lastRelay = Math.max(...regional.map((n) => n.lastRelayedAt ?? -Infinity).filter((t) => t <= s.now));
    const rep = s.delivery ? reportingAsRead(s.delivery, s.deliveryAt, Date.now()) : reporting({ state: s.deliveryFailed ? "failed" : "loading" }, Date.now());
    const gateways = s.delivery?.receivers ?? [];
    const through = ms(s.delivery?.stream.rolledUpThrough);
    const counted = countedHours(through, DAYS).filter((t) => t >= s.deliveryFrom), buckets = counted.length ? counted : hourBuckets(s.now, DAYS);
    // How active: the busiest listening gateway's own pace against its own week. Gateways hear the same packets, so they are never added up.
    const paces = gateways.filter((g) => rep.radios.some((r) => r.id === g.id)).map((g) => against(gatewayRhythm(g, buckets, through).values)).sort((a, b) => (b.latest ?? 0) - (a.latest ?? 0));
    const pace = paces[0];
    // Activity is concluded only from a current read of a current source.
    const current = !s.stale && !s.sourceStale;
    return html`
      ${pageHero({ kicker: "Mesh network · Ebbetts Pass", title: meshTitle(live.length, current ? regional.length : 0),
        lead: html`<span class="mesh-live">${!current ? "How active it is now is not known." : Number.isFinite(lastRelay) ? html`<span class="live-dot" aria-hidden="true"></span><span>Last packet relayed ${ageText(s.now - lastRelay)} ago</span>` : s.error ? "Activity is not known." : "Reading the mesh…"}</span>` })}
      ${s.error ? html`<p class="callout">${s.error}</p>` : nothing}
      ${current ? nothing : html`<p class="callout">${s.stale ? `Newer readings could not be loaded. Nodes and links are as of ${fmt(s.readAt)}.` : "The mesh source is not current: nodes and links may be out of date."}</p>`}
      <div class="stats stats--compact mesh-kpis">
        ${stat({ label: "Nodes here", value: String(regional.length || "—"), sub: "on the corridor", href: nodes, actionLabel: "Every node here" })}
        ${stat({ label: "Reaches", value: String(beyond.size || "—"), sub: touching.length || !s.error ? `nodes beyond, over ${touching.length} links` : "links could not be read", href: `${nodes}#beyond`, actionLabel: "The nodes beyond" })}
        ${stat({ label: "Pace", value: pace?.latest !== undefined ? `${pace.latest.toFixed(0)}/min` : rep.state === "loading" ? "…" : "—", sub: pace?.text ? `packets, ${pace.text}` : rep.state === "loading" ? "" : rep.state === "unknown" ? "the record could not be read" : "no gateway record", href: packetsUrl(state), actionLabel: "Packets heard" })}
        ${stat({ label: "Gateways listening", value: rep.state === "current" ? `${rep.radios.length} of ${gateways.length}` : rep.state === "loading" ? "…" : "Not known", sub: rep.radios.map((r) => short(r.name)).join(", ") || " ", ...(rep.radios.length === 1 ? { href: href(nodeKey(rep.radios[0].id)), actionLabel: `What ${rep.radios[0].name} hears` } : { href: "#mesh-week", actionLabel: "Every gateway's week" }) })}
      </div>
      <div class="columns columns--wide-narrow mesh-now">
        <section class="mesh-map-section" aria-label="Mesh map">
          <ul class="mesh-legend" aria-label="Map key">
            <li><span class="mesh-key mesh-key--pulse"></span>Active in the last hour</li>
            <li><span class="mesh-dot" style="--key: var(--chart-ochre)"></span>Worth watching</li>
            <li><span class="mesh-dot" style="--key: var(--signal-orange)"></span>Silent or low battery</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-pine)"></span>Link used in the last day</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--ink-muted)"></span>Older</li>
            <li><span class="mesh-key mesh-key--weight"></span>More packets</li>
          </ul>
          <div id="mesh-network-map"></div>
        </section>
        ${card({ variant: "panel", title: "Arriving now", as: "section", class: "mesh-arriving", footer: html`${moreLink(packetsUrl(state), "All packets")} ${moreLink(stateUrl({ ...changeView({ ...state, timeExplicit: false }, "messages"), node: "", compare: "" }), "Messages")}` },
          s.arriving.length ? html`<div class="feed" data-nosnippet>${repeat(s.arriving, packetKey, (p) => packetItem(p, state))}</div>${s.arrivingState === "failed" ? html`<p class="meta" role="status">Newer packets could not be read; these are as of ${fmt(s.arrivingAt)}.</p>` : rep.warning ? html`<p class="meta" role="status">${rep.warning}</p>` : nothing}`
          : html`<p class="meta" role="status">${s.arrivingState === "loading" ? "Reading the latest packets…" : s.arrivingState === "failed" ? "The latest packets could not be read." : "No packets listed."}</p>`)}
      </div>
      ${weekPanel(s, regional, buckets, through, href, (a, b) => packetsThen(state, a, b), (pattern) => store.set({ pattern }), (cell) => store.set({ cell }))}
      <p class="meta mesh-footnote" data-page-updated>What the gateways heard is not everything that was sent. Updated ${fmt(s.generatedAt)}, refreshing every minute.</p>`;
  }, { signal });

  /** The map keeps its instance; new data updates its sources (no rebuild, no refit). */
  function features(s: State, chosen?: string) {
    const keys = new Set(s.nodes.filter((n) => n.inRegion).map((n) => n.key));
    const issueOf = new Map(attention(s.nodes, s.archives, s.now).map((a) => [a.node.key, a]));
    const busiest = Math.max(1, ...s.links.filter((l) => keys.has(l.a) && keys.has(l.b)).map((l) => l.observations));
    // A chosen node brings its own links up and lets the rest fall back; a chosen link, itself and its two ends.
    const lit = (l: MeshLink) => !chosen || chosen === `link:${l.a}:${l.b}` || chosen === `node:${l.a}` || chosen === `node:${l.b}`;
    const ends = new Set(chosen ? [chosen.replace(/^node:/, ""), ...s.links.filter(lit).flatMap((l) => [l.a, l.b])] : []);
    const named = new Map(s.nodes.map((n) => [n.key, n.name]));
    const linkFeatures = s.links.flatMap((l) => {
      const inside = keys.has(l.a) && keys.has(l.b), touches = keys.has(l.a) || keys.has(l.b);
      if (!touches) return [];
      const look = linkLook(l, busiest, s.now), on = lit(l);
      return [{ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: l.coordinates }, properties: {
        id: `link:${l.a}:${l.b}`, kind: "link", a: l.a, b: l.b, label: `${named.get(l.a) ?? "Node"} ↔ ${named.get(l.b) ?? "node"}`,
        // Beyond-region links are context until one of their nodes is chosen: thin, grey and faint, under everything regional.
        ...(inside || (chosen && on) ? look : { tone: "muted", weight: 0.6, opacity: 0.14 }), ...(on ? {} : { opacity: inside ? 0.12 : 0.05 }), z: on && chosen ? 4 : inside ? 3 : 1,
      } }];
    });
    const remoteShown = new Set(linkFeatures.flatMap((f) => [f.properties.a, f.properties.b]).filter((k) => !keys.has(k)));
    const nodeFeatures = s.nodes.filter((n) => n.coordinates && (keys.has(n.key) || remoteShown.has(n.key))).map((n) => {
      const inside = keys.has(n.key), active = lastActive(n, s.now);
      return { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: n.coordinates! }, properties: {
        id: `node:${n.key}`, kind: "node", key: n.key,
        ...(inside ? { label: n.name.replace(/^SIERRA /, ""), focus: true } : {}),
        tone: inside ? nodeTone(n, issueOf.get(n.key), s.now) : "muted",
        radius: inside ? 7 : 3, opacity: chosen && !ends.has(n.key) ? 0.3 : inside ? 1 : 0.55, z: inside ? 5 : 2,
        pulse: inside && active !== undefined && s.now - active <= HOUR,
      } };
    });
    return { type: "FeatureCollection" as const, features: [...linkFeatures, ...nodeFeatures] };
  }
  // The selection is kept by feature id, since indices shift when data or the scope changes.
  let lastMapKey = "", selectedId: string | undefined;
  const draw = (s: State) => {
    const host = document.getElementById("mesh-network-map");
    if (!host || !s.nodes.length) return;
    const fc = features(s, selectedId);
    const key = JSON.stringify(fc.features.map((f) => f.properties));
    if (!map) {
      map = createGeoMap({ label: "Mesh nodes in the region, their links, and links beyond the region", data: fc, basemap: true, large: true, fitFocus: true, labels: true, featureList: false,
        card: (f) => mapCard(store.get(), f.properties ?? {}, href) });
      host.replaceChildren(map);
      map.addEventListener("feature-select", (event) => { selectedId = (event as CustomEvent).detail.feature.properties?.id; draw(store.get()); }, { signal });
      map.addEventListener("feature-clear", () => { selectedId = undefined; draw(store.get()); }, { signal });
    } else if (key !== lastMapKey) {
      map.data = fc;
      const index = selectedId ? fc.features.findIndex((f) => f.properties.id === selectedId) : -1;
      map.selected = index >= 0 ? index : undefined;
      if (index < 0) selectedId = undefined;
    } else if (selectedId) map.update({}); // refresh the open card's ages
    lastMapKey = key;
  };
  store.subscribe(draw, { signal });

  await loadLayers();
  // Left during the first load: start nothing that would outlive the page.
  if (signal.aborted) return;
  void loadDelivery(); void loadArriving();
  if (location.hash === "#mesh-week") requestAnimationFrame(() => document.getElementById("mesh-week")?.scrollIntoView({ block: "start" }));
  const timers = [
    setInterval(tick, 10_000),
    setInterval(() => void loadLayers(), REFRESH_MS),
    setInterval(() => { if (!document.hidden) void loadArriving(); }, ARRIVING_MS),
    setInterval(() => { void loadDelivery(); if (askedWeek) loadWeek(); }, 10 * REFRESH_MS),
  ];
  // Back from another tab: read at once, not at the next turn of a timer.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { void loadLayers(); void loadArriving(); void loadDelivery(); if (askedWeek) loadWeek(); } }, { signal });
  signal.addEventListener("abort", () => timers.forEach(clearInterval));
}
const short = (name: string) => nameText(name).replace(/^SIERRA /i, "");

/**
 * Every radio's week: gateways first (what each heard), then the radios a
 * monitor counts for. A cell is read under
 * its strip and, selected, leads to its radio; a gateway's also to what was
 * heard then, which is every radio's packets and so is offered nowhere else. A radio
 * nobody counts for has no row of empty cells; it is named under the grid.
 */
function weekPanel(s: State, regional: MeshNode[], buckets: number[], through: number, href: (key: string) => string, packets: (from: number, to: number) => unknown, onPattern: (p: Pattern) => void, onCell: (cell: State["cell"]) => void) {
  const pattern = patterns.find((p) => p.id === s.pattern)!;
  const blank = (values: (number | null)[]): Rhythm => ({ values, off: values.map(() => false) });
  const gateways = s.delivery?.receivers ?? [], listed = new Set(gateways.map((g) => nodeKey(g.id)));
  const alarm = new Set(attention(s.nodes, s.archives, s.now).filter((a) => a.worst === "alarm").map((a) => a.node.key));
  const metric: Record<Exclude<Pattern, "errors">, TelemetryMetric> = { activity: "packetsReceivedPerMinute", battery: "batteryVolts", signal: "lastSnrDb" };
  const measured = (pattern.id === "errors" ? errorRateRows(regional, s.archives, buckets) : heatmapRows(regional, s.archives, metric[pattern.id], buckets)).filter((r) => r.values.some((v) => v !== null));
  const rows = [
    ...(pattern.id === "activity" ? gateways.map((g) => ({ key: nodeKey(g.id), name: g.name, group: "Gateways", rhythm: gatewayRhythm(g, buckets, through) })) : []),
    ...measured.filter((r) => pattern.id !== "activity" || !listed.has(r.node.key)).map((r) => ({ key: r.node.key, name: r.node.name, group: pattern.id === "activity" ? "Repeaters" : "", rhythm: blank(r.values) })),
  ];
  const without = regional.filter((n) => !rows.some((r) => r.key === n.key) && !s.archivesFailed.has(n.key)).sort((a, b) => a.name.localeCompare(b.name));
  const unread = regional.filter((n) => s.archivesFailed.has(n.key) && !rows.some((r) => r.key === n.key)), recordFailed = pattern.id === "activity" && s.deliveryFailed;
  // A gateway counts a packet once, a repeater every copy it receives: each has its own scale.
  const groups = [...new Set(rows.map((r) => r.group))].map((name) => ({ name, rows: rows.filter((r) => r.group === name) }));
  const named = (list: MeshNode[]) => list.map((n, i) => html`${i ? " · " : ""}<a href=${href(n.key)}>${short(n.name)}</a>`);
  const size = s.narrow ? NARROW_HOURS : 1;
  const starts = spans(buckets, size);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "short" }), hour = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hour: "numeric", hourCycle: "h23" });
  /** Where the selected cell stands in a group: the hours move on, and a phone joins them, so it is found by its time. */
  const placeOf = (list: typeof rows) => {
    const row = list.findIndex((r) => r.key === s.cell?.key), column = starts.findIndex((t) => s.cell && t.from <= s.cell.at && s.cell.at < t.to);
    return row >= 0 && column >= 0 ? { row, column } : undefined;
  };
  const actions = (list: typeof rows, at: ReturnType<typeof placeOf>) => at && html`${moreLink(href(list[at.row].key), "Open node")}${list[at.row].group === "Gateways" && joinHours(list[at.row].rhythm, starts).values[at.column] !== null ? packets(starts[at.column].from, starts[at.column].to) : nothing}`;
  return card({ variant: "panel", title: "The last seven days", kicker: "Every node, hour by hour", as: "section", class: "mesh-week", id: "mesh-week",
    actions: segmented({ name: "mesh-pattern", label: "Show", options: patterns.map((p) => ({ value: p.id, label: p.label })), value: pattern.id, onChange: (v) => onPattern(v as Pattern) }) },
    html`${rows.length ? groups.map((g, i) => heatmap({
        label: `${pattern.label} by radio${g.name ? `: ${g.name}` : ""}`, summary: `${g.rows.length} radios over ${DAYS} days.`,
        columns: starts.map((t) => ({ label: cellTime(t.from, t.to), tick: i === groups.length - 1 && Number(hour.format(t.from)) % 24 < size ? day.format(t.from) : undefined })),
        rows: g.rows.map((r) => { const joined = joinHours(r.rhythm, starts); return { label: short(r.name), href: href(r.key), group: g.name || undefined, values: joined.values, off: joined.off, note: alarm.has(r.key) ? "●" : undefined }; }),
        unit: pattern.unit, decimals: pattern.decimals, color: pattern.color, legend: pattern.legend, offLabel: "not listening",
        selected: placeOf(g.rows), readout: { onSelect: (c) => onCell(c && { key: g.rows[c.row].key, at: starts[c.column].to - HOUR }), actions: actions(g.rows, placeOf(g.rows)) },
      })) : html`<p class="meta" role="status">${s.archivesLoading ? "Reading the week…" : unread.length || recordFailed ? "The week could not be read." : "No readings in the last seven days."}</p>`}
      ${recordFailed && rows.length ? html`<p class="meta" role="status">The gateways' record could not be read.</p>` : nothing}
      ${unread.length ? html`<p class="meta mesh-without">Could not be read: ${named(unread)}</p>` : nothing}
      ${without.length && !s.archivesLoading ? html`<p class="meta mesh-without">No hourly record: ${named(without)}</p>` : nothing}`);
}

/** The card over the map for a clicked node or link. */
function mapCard(s: State, p: Record<string, any>, href: (key: string) => string) {
  const named = (key: string) => s.nodes.find((n) => n.key === key);
  const short = (key: string) => (nameText(named(key)?.name) || key.slice(0, 6)).replace(/^SIERRA /, "");
  const linksOf = (key: string) => s.links.filter((l) => l.a === key || l.b === key);
  if (p.kind === "link") {
    const l = s.links.find((x) => x.a === p.a && x.b === p.b);
    if (!l) return nothing;
    const today = linkedToday(l.lastSeen, s.now), inside = !!(named(l.a)?.inRegion && named(l.b)?.inRegion);
    return html`<div class="mesh-card">
      <p class="mesh-card__title"><a href=${href(l.a)}>${short(l.a)}</a> ↔ <a href=${href(l.b)}>${short(l.b)}</a></p>
      <p class="mesh-card__status"><span class="mesh-dot" style=${`--key: var(--${today ? "chart-pine" : "ink-muted"})`}></span>${today ? "Used in the last day" : "Not used in the last day"}${inside ? "" : " · leaves the region"}</p>
      <dl class="mesh-card__facts">
        <div><dt>Packets · 72 h</dt><dd>${l.observations.toLocaleString()}</dd></div>
        <div><dt>Last seen</dt><dd>${ageText(s.now - l.lastSeen)} ago</dd></div>
      </dl>
    </div>`;
  }
  const n = named(p.key);
  if (!n) return nothing;
  const active = lastActive(n, s.now);
  const activeText = active !== undefined ? `${ageText(s.now - active)} ago` : "—";
  if (!n.inRegion)
    return html`<div class="mesh-card">
      <p class="mesh-card__title"><bdi>${nameText(n.name)}</bdi></p>
      <p class="mesh-card__status"><span class="mesh-dot" style="--key: var(--ink-muted)"></span>Beyond the region</p>
      <dl class="mesh-card__facts">
        <div><dt>Last active</dt><dd>${activeText}</dd></div>
        <div><dt>Links here</dt><dd>${linksOf(n.key).length}</dd></div>
      </dl>
      <p class="mesh-card__more"><a href=${href(n.key)}>Open this node →</a></p>
    </div>`;
  const issue = attention(s.nodes, s.archives, s.now).find((a) => a.node.key === n.key);
  const tone = nodeTone(n, issue, s.now);
  const archive = s.archives.get(n.key);
  const battery = archive ? telemetrySeries(archive, "batteryVolts").latest : undefined;
  const traffic = archive ? telemetrySeries(archive, "packetsReceivedPerMinute").summary?.value : undefined;
  const status = issue ? (issue.worst === "alarm" ? "Needs investigation" : "Worth watching") : tone === "pine" ? "Active in the last hour" : "Quiet";
  return html`<div class="mesh-card">
    <p class="mesh-card__title"><bdi>${nameText(n.name)}</bdi></p>
    <p class="mesh-card__status"><span class="mesh-dot" style=${`--key: ${tone === "alarm" ? "var(--signal-orange)" : tone === "muted" ? "var(--ink-muted)" : `var(--chart-${tone})`}`}></span>${status}</p>
    <dl class="mesh-card__facts">
      <div><dt>Last active</dt><dd>${activeText}</dd></div>
      <div><dt>Links</dt><dd>${linksOf(n.key).length}</dd></div>
      ${battery !== undefined ? html`<div><dt>Battery</dt><dd>${battery.toFixed(2)} V</dd></div>` : nothing}
      ${traffic !== undefined ? html`<div><dt>Traffic · 7 d</dt><dd>${traffic.toFixed(0)}/min</dd></div>` : nothing}
      <div><dt>Monitor</dt><dd>${n.admin ? (n.reachability === "UNREACHABLE" ? "Can't reach it" : "Reachable") : "None"}</dd></div>
    </dl>
    ${issue ? html`<ul class="mesh-issues__why mesh-card__issues">${issue.issues.map((i) => html`<li class=${i.severity}>${i.text}</li>`)}</ul>` : nothing}
    <p class="mesh-card__more"><a href=${href(n.key)}>Open this node →</a></p>
  </div>`;
}
