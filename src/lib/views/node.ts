/**
 * One radio: a repeater, a companion, or a gateway, which is a radio that also
 * says what it hears. Every link to a node on Grid lands here. In the order
 * every record keeps (`recordLayout`): what it is and how it is doing, a few
 * figures, its last seven days hour by hour, who it exchanges packets with, and its raw
 * readings folded last. An hour without a record is drawn as "not listening",
 * never as silence (`mesh-rhythm.ts`).
 */
import type { Context } from "../context";
import { data } from "../context";
import { fmt } from "../render";
import { viewFor } from "../../config/views";
import { nodeUrl, packetsUrl, recordUrl } from "../state";
import { reportProfile } from "../report-profile";
import type { Report } from "../event-model";
import { attention, heatmapRows, ageText, lastActive, LAYERS_STALE_MS, linkStrength, strengthTone, type MeshNode } from "../mesh-fleet";
import { telemetryMetrics, telemetrySeries, type TelemetryMetric } from "../mesh-telemetry";
import { neighbourFeatures, neighbours, type NodeLinks } from "../mesh-neighbours";
import { answerWords, heardFromView, mapFeatures, nodeKey, placeIndex, reachOfView, readWithRetry, windowText, PREFIXES_SHOWN, type Answer, type HeardFrom, type ReachOf } from "../mesh-reach";
import { against, countedHours, gatewayRhythm, type HourlyDelivery, type Rhythm } from "../mesh-rhythm";
import { reporting, reportingAsRead, type Delivery, type Packet } from "../mesh-packets";
import { nameText } from "../mesh-messages";
import { announcementItem, packetItem, weekHeat } from "../mesh-parts";
import { pageHero } from "../hero";
import { mountNodes } from "./nodes";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, feedItem, moreLink, propertyList, recordLayout, recordSection, segmented, stat, trendList } from "@sierragridteam/design-system/lib/ui";
import { createGeoMap, type SierraGeoMap } from "@sierragridteam/design-system/lib/geo-map";
import { defineSparkline } from "@sierragridteam/design-system/lib/sparkline";
import { defineSelect } from "@sierragridteam/design-system/lib/select";
import type { V1MeshTelemetryArchive } from "@sierragridteam/sdk";

const HOUR = 3_600_000, DAYS = 7;
const NEIGHBOURS_SHOWN = 8;
type Got<T> = { state: "loading" } | { state: "failed"; missing?: boolean } | { state: "ready"; value: T };
type Page = {
  report: Got<Report>; archive: Got<V1MeshTelemetryArchive>; links: Got<NodeLinks>; delivery: Got<HourlyDelivery & Delivery>;
  hears: Answer<HeardFrom>; heardBy: Answer<ReachOf>; packets: Got<Packet[]>; days: 1 | 7; /** The hour selected in the week: its start (the last one of a joined cell). */ hour?: number; narrow: boolean; now: number;
  /** Refreshes have failed for a while: what was read is no longer about now. */
  old: boolean;
};

export async function mount(ctx: Context) {
  const { state, client, $, signal } = ctx;
  const key = state.node;
  if (!key) return mountNodes(ctx);
  defineSparkline(); defineSelect();
  const id = `meshcore:${key}`;
  const phone = matchMedia("(max-width: 700px)");
  const store = createStore<Page>({ report: { state: "loading" }, archive: { state: "loading" }, links: { state: "loading" }, delivery: { state: "loading" }, hears: { state: "loading" }, heardBy: { state: "loading" }, packets: { state: "loading" }, days: 7, narrow: phone.matches, now: Date.now(), old: false });
  phone.addEventListener("change", () => store.set({ narrow: phone.matches }), { signal });
  const read = <K extends "report" | "archive" | "links" | "delivery" | "packets">(name: K, get: () => Promise<unknown>) =>
    get().then((value) => { if (!signal.aborted) store.set({ [name]: { state: "ready", value }, now: Date.now() } as unknown as Partial<Page>); },
      (error) => { if (!signal.aborted) store.set({ [name]: { state: "failed", missing: Number((error as { status?: unknown } | null)?.status) === 404 } } as unknown as Partial<Page>); });
  const sleep = (ms: number) => new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); });
  const waited = <T,>(name: "hears" | "heardBy", get: () => Promise<T>) => readWithRetry(get, { sleep, aborted: () => signal.aborted, onWait: (waiting) => { if (!signal.aborted) store.set({ [name]: { state: "loading", waiting } } as Partial<Page>); } });
  /** The seven days asked for: an hour outside them was not asked about, so it is never drawn. Moved on by each read of the hourly record. */
  const weekOf = (t: number) => { const end = Math.floor(t / HOUR) * HOUR; return Array.from({ length: DAYS * 24 }, (_, i) => end - (DAYS * 24 - i) * HOUR); };
  let whole = weekOf(Date.now()), deliveryAt = Date.now(), archiveAt = Date.now();

  /** What the reads say of this radio, in one place. */
  function derived(s: Page) {
    const report = s.report.state === "ready" ? s.report.value : undefined, m = report?.mesh as Record<string, any> | undefined;
    const receiver = s.delivery.state === "ready" ? s.delivery.value.receivers.find((r) => nodeKey(r.id) === key) : undefined;
    const rep = s.delivery.state === "ready" ? reportingAsRead(s.delivery.value, deliveryAt, Date.now()) : reporting(s.delivery, s.now);
    // A companion is what a gateway is; until the record says whether this one listens, its silence is not judged.
    const unsure = !receiver && s.delivery.state !== "ready" && /companion/i.test(m?.nodeType ?? "");
    const listening = rep.radios.some((r) => nodeKey(r.id) === key);
    const hears = s.hears.state === "ready" ? heardFromView(s.hears.value, placeIndex([])).find((g) => nodeKey(g.id) === key) : undefined;
    const name = nameText(m?.name) || nameText(receiver?.name) || (report?.headline ?? "").replace(/\s*\(companion\)$/i, "") || `Radio ${key.slice(0, 6)}`;
    const g = report?.geometry?.object as { type?: string; coordinates?: [number, number] } | undefined;
    const at = g?.type === "Point" ? g.coordinates : undefined;
    const stamp = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? Date.parse(v) : undefined);
    // A record keeps its clocks beside its readings; the map layer has them on the node itself.
    const t = m?.telemetry, admin = t?.admin;
    const node: MeshNode = { key, name, type: m?.nodeType ?? "", inRegion: true, coordinates: at, lastHeardAt: stamp(t?.lastHeardAt), lastRelayedAt: stamp(t?.lastRelayedAt), reachability: m?.reachability,
      admin: admin?.lastSuccessAt ? { lastSuccessAt: stamp(admin.lastSuccessAt), batteryVolts: admin.batteryVolts, reporterId: admin.reporterId } : undefined };
    const archive = s.archive.state === "ready" ? s.archive.value : undefined;
    const archives = new Map(archive ? [[key, archive]] : []);
    let rhythm: Rhythm | undefined, hours = whole;
    if (receiver && s.delivery.state === "ready") {
      const through = Date.parse(s.delivery.value.stream.rolledUpThrough ?? "");
      hours = countedHours(through).filter((t) => t >= whole[0] && t <= whole.at(-1)!);
      rhythm = gatewayRhythm(receiver, hours, through);
    }
    else if (archive) {
      hours = weekOf(archiveAt);
      const values = heatmapRows([node], archives, "packetsReceivedPerMinute", hours)[0]?.values ?? [];
      if (values.some((v) => v !== null)) rhythm = { values, off: values.map(() => false) };
    }
    const around = s.links.state === "ready" ? neighbours(key, s.links.value, at) : [];
    return { report, m, receiver, unsure, rep, listening, hears, name, at, node, archive, archives, rhythm, around, hours, active: lastActive(node, s.now),
      // A gateway heard packets, or a link names it: silence on the air is not a fault for a radio that listens.
      issues: !report ? [] : receiver || unsure ? attention([node], archives, s.now).flatMap((a) => a.issues).filter((i) => !/^(Silent|Quiet) on the mesh|^No activity/.test(i.text)) : attention([node], archives, s.now).flatMap((a) => a.issues) };
  }
  const link = (k: string, text: string) => html`<a href=${nodeUrl(state, k)}><bdi>${text}</bdi></a>`;
  const words = (g: { state: string }, what: string) => html`<p class="meta" role="status">${g.state === "failed" ? `${what} could not be read.` : `Reading ${what[0].toLowerCase()}${what.slice(1)}…`}</p>`;

  const askHears = () => { store.set({ hears: { state: "loading" } }); void waited("hears", () => data(client.getMeshHeardFrom({}, { signal }))).then((a) => { if (!signal.aborted) store.set({ hears: a as Answer<HeardFrom> }); }); };
  const askHeardBy = () => { store.set({ heardBy: { state: "loading" } }); void waited("heardBy", () => data(client.getMeshReachOf({ node: key }, { signal }))).then((a) => { if (!signal.aborted) store.set({ heardBy: a as Answer<ReachOf> }); }); };
  const unanswered = (w: { text: string; retry: boolean }, again: () => void) => html`<p class="meta" role="status">${w.text}</p>${w.retry ? html`<p><button type="button" class="btn btn--outline btn--sm" @click=${again}>Try again</button></p>` : nothing}`;

  region($("content"), store, (s) => {
    const d = derived(s);
    if (s.report.state === "failed" && s.delivery.state !== "loading" && !d.receiver)
      return s.report.missing && s.delivery.state === "ready"
        ? callout(html`Grid has no record of a radio with this key. ${moreLink(viewFor("node").path, "All nodes")}`, { tone: "brass", title: "This radio is not on record" })
        : callout(html`The service did not answer, so nothing is known of it here. <button type="button" class="btn btn--outline btn--sm" data-retry>Try again</button> ${moreLink(viewFor("node").path, "All nodes")}`, { tone: "brass", title: "This radio could not be read" });
    const gateway = !!d.receiver, last = d.receiver?.lastHeardHour ? Date.parse(d.receiver.lastHeardHour) : NaN;
    const state_ = gateway
      ? d.rep.state !== "current" ? { label: "Not known", tone: "muted" as const } : d.listening ? { label: "Listening", tone: "ok" as const } : { label: "Not listening", tone: "alarm" as const }
      : s.old ? { label: "Not known", tone: "muted" as const }
      : d.unsure ? { label: s.delivery.state === "loading" ? "Reading" : "Not known", tone: "muted" as const }
      : d.active === undefined ? { label: s.report.state === "loading" ? "Reading" : s.report.state === "failed" ? "Not known" : "Not heard", tone: "muted" as const } : s.now - d.active <= HOUR ? { label: "Active", tone: "ok" as const } : s.now - d.active <= 12 * HOUR ? { label: "Heard today", tone: "ok" as const } : { label: "Quiet", tone: "elevated" as const };
    const battery = d.archive ? telemetrySeries(d.archive, "batteryVolts") : undefined;
    const lastBattery = battery?.points.filter((p) => p.value !== null).at(-1), volts = lastBattery?.value ?? d.node.admin?.batteryVolts ?? undefined;
    const voltsAt = lastBattery?.time ?? d.node.admin?.lastSuccessAt;
    const pace = d.rhythm ? against(d.rhythm.values) : undefined;
    const near = d.around.filter((n) => (n.distanceKm ?? Infinity) <= 40).length;
    const facts = html`
      ${gateway
        ? html`${stat({ label: "Heard · 24 h", value: d.hears ? d.hears.packets.toLocaleString("en-US") : s.hears.state === "loading" ? "…" : "—", sub: d.listening ? "packets" : Number.isFinite(last) ? `last record ${fmt(last)}` : "no record", ...(d.listening ? { href: packetsUrl(state), actionLabel: "Packets heard" } : {}) })}
          ${stat({ label: "Hears directly", value: d.hears ? String(d.hears.nodes.length) : s.hears.state === "loading" ? "…" : "—", sub: d.hears ? "named repeaters" : "not known", ...(d.hears ? { href: "#neighbours", actionLabel: "Repeaters it hears" } : {}) })}`
        : html`${stat({ label: "Last active", value: d.active === undefined ? "—" : ageText(s.now - d.active), sub: d.active === undefined ? "nothing heard on record" : "ago on the mesh" })}
          ${stat({ label: "Links · 72 h", value: s.links.state === "ready" ? String(d.around.length) : s.links.state === "failed" ? "—" : "…", sub: s.links.state === "ready" ? `${near} within 40 km` : s.links.state === "failed" ? "could not be read" : "", ...(d.around.length ? { href: "#neighbours", actionLabel: "Neighbors" } : {}) })}`}
      ${pace?.latest !== undefined ? stat({ label: "Pace", value: `${pace.latest.toFixed(0)}/min`, sub: pace.text }) : nothing}
      ${volts !== undefined && volts !== null ? stat({ label: "Battery", value: `${volts.toFixed(2)} V`, sub: voltsAt ? `read ${ageText(s.now - voltsAt)} ago` : "" }) : nothing}`;
    // Which count it is depends on whether this is a gateway, which is not known until the record is read.
    const weekTitle = gateway ? "Packets heard, last 7 days" : s.delivery.state === "ready" ? "Packets received, last 7 days" : "Packets, last 7 days";
    const hasMap = d.at ? true : !!d.hears?.nodes.length;
    const profile = d.report ? reportProfile(d.report, [], s.now) : undefined;
    return recordLayout({
      class: "node-page",
      header: pageHero({ title: html`<bdi>${d.name}</bdi>`, lead: html`<span class="node-state">${badge(state_.label, { tone: state_.tone })}<span>${[
        gateway ? "Gateway" : /repeater/i.test(d.node.type) ? "Repeater" : /companion/i.test(d.node.type) ? "Companion" : d.node.type || "Node",
        gateway && d.active !== undefined ? `Announced itself ${ageText(s.now - d.active)} ago` : "", d.report?.areaLabel ?? "", `key ${key.slice(0, 6)}`].filter(Boolean).join(" · ")}</span></span>` }),
      notice: d.issues.length ? html`<ul class="node-issues">${d.issues.map((i) => html`<li>${badge(i.text, { tone: i.severity === "alarm" ? "alarm" : "elevated" })}</li>`)}</ul>` : nothing,
      facts,
      lead: d.rhythm
        ? recordSection({ title: weekTitle, level: 2, note: "by hour", id: "week" },
            weekHeat({ label: `${d.name}, packets by hour`, hours: d.hours, rhythm: d.rhythm, unit: "/min", state, narrow: s.narrow, selectedFrom: s.hour, onSelect: (hour) => store.set({ hour }), packets: gateway }))
        : s.archive.state === "loading" || s.delivery.state === "loading" ? recordSection({ title: weekTitle, level: 2 }, words({ state: "loading" }, "The hourly record"))
        : recordSection({ title: weekTitle, level: 2 }, html`<p class="meta">${s.archive.state === "failed" || s.delivery.state === "failed" ? "The hourly record could not be read." : "No monitor counts this radio's packets, so there is no hourly record."}</p>`),
      main: html`
        ${recordSection({ title: gateway ? "What it hears" : "Neighbors", level: 2, id: "neighbours", note: gateway ? (s.hears.state === "ready" ? windowText(s.hears.value) : "") : "last 72 h" }, html`
          ${hasMap ? html`<div id="node-map"></div>` : nothing}
          ${gateway ? hearsList(s, d) : s.links.state !== "ready" ? words(s.links, "Links") : around(d, s.now)}`)}
        ${recordSection({ title: gateway ? "Latest packets heard" : "Node announcements", level: 2, actions: gateway ? moreLink(packetsUrl(state), "All packets") : undefined }, recent(s, gateway))}`,
      aside: html`
        ${d.node.admin || d.archive?.samples.length ? recordSection({ title: "Readings", level: 2, actions: segmented({ name: "node-days", label: "Period", value: String(s.days), options: [{ value: "1", label: "24 h" }, { value: "7", label: "7 days" }], onChange: (v) => store.set({ days: v === "1" ? 1 : 7 }) }) }, readings(s, d.archive)) : nothing}
        ${gateway ? nothing : recordSection({ title: "Heard by gateways", level: 2, note: s.heardBy.state === "ready" ? windowText(s.heardBy.value) : "" }, heardBy(s))}`,
      asideLabel: "Readings and which gateways hear it",
      raw: html`
        ${profile?.sections.length ? html`<details class="report-older"><summary>All readings</summary><div class="node-raw">${profile.sections.map((x) => recordSection({ title: x.title }, propertyList({ label: x.title, items: x.items })))}</div></details>` : nothing}
        ${d.report?.revision ? html`<p class="meta">${html`<a href=${recordUrl(state, id, String(d.report.revision))}>Every saved version</a>`} · Grid record <code>${id}</code></p>` : nothing}
        <p class="meta" data-page-updated>Updated ${fmt(s.now)}. Heard is one way: a radio missing here is not out of reach.</p>`,
    });
  }, { signal });

  function hearsList(s: Page, d: ReturnType<typeof derived>) {
    const w = answerWords(s.hears, "what this gateway hears");
    if (w) return unanswered(w, askHears);
    const g = d.hears;
    if (!g) return html`<p class="meta">${d.listening ? "Nothing recorded in these hours." : "Not listening in these hours, so not known."}</p>`;
    return html`<div class="feed">${g.nodes.map((n) => feedItem({ dense: true, level: 3, title: html`<span class="mesh-dot" style=${`--key: var(--chart-${strengthTone[n.strength]})`}></span><bdi>${n.name}</bdi>`, href: nodeUrl(state, nodeKey(n.id)), place: n.signal,
        trailing: html`${share(n.packets, g.packets)} · ${n.packets.toLocaleString("en-US")}` }))}</div>
      ${g.prefixes.length ? html`<p class="meta">Not told apart: ${g.prefixes.slice(0, PREFIXES_SHOWN).map((p, i) => html`${i ? ", " : ""}<code>${p.prefix}</code> ${p.packets.toLocaleString("en-US")} (${p.text.toLowerCase()})`)}${g.prefixes.length > PREFIXES_SHOWN ? ` and ${g.prefixes.length - PREFIXES_SHOWN} more` : ""}</p>` : nothing}`;
  }
  const share = (n: number, of: number) => (of ? `${Math.max(1, Math.round((100 * n) / of))}%` : "—");
  function around(d: ReturnType<typeof derived>, now: number) {
    if (!d.around.length) return html`<p class="meta">None observed.</p>`;
    const row = (n: (typeof d.around)[number]) => feedItem({ dense: true, level: 3, title: html`<bdi>${nameText(n.name)}</bdi>`, href: nodeUrl(state, n.key),
      place: [n.distanceKm === undefined ? "" : `${Math.round(n.distanceKm)} km`, Number.isFinite(n.lastSeen) ? `${ageText(now - n.lastSeen)} ago` : ""].filter(Boolean).join(" · "), trailing: `${n.observations.toLocaleString("en-US")} packets` });
    return html`<div class="feed">${repeat(d.around.slice(0, NEIGHBOURS_SHOWN), (n) => n.key, row)}</div>
      ${d.around.length > NEIGHBOURS_SHOWN ? html`<details class="report-older"><summary>Show ${d.around.length - NEIGHBOURS_SHOWN} more</summary><div class="feed">${d.around.slice(NEIGHBOURS_SHOWN).map(row)}</div></details>` : nothing}`;
  }
  function recent(s: Page, gateway: boolean) {
    if (s.packets.state !== "ready") return words(s.packets, "Recent packets");
    // The service cannot be asked for one gateway's packets, so a gateway's list is only drawn while it is the one listening.
    const alone = gateway && s.delivery.state === "ready" && derived(s).rep.radios.length === 1 && derived(s).listening;
    if (gateway && !alone) return html`<p class="meta">${derived(s).listening ? "Several gateways are listening; the packet list covers all of them." : derived(s).rep.state === "current" ? "Not listening now." : "Whether it is listening now is not known."}</p>`;
    const mine = gateway ? s.packets.value : s.packets.value.filter((p) => p.sender && nodeKey(p.sender.id) === key);
    if (!mine.length) return html`<p class="meta">${gateway ? "No packets listed." : "None among the latest announcements read."}</p>`;
    return html`<div class="feed">${mine.slice(0, 6).map((p) => (gateway ? packetItem : announcementItem)(p, state))}</div>`;
  }
  function readings(s: Page, archive?: V1MeshTelemetryArchive) {
    if (!archive) return words(s.archive, "Readings");
    const since = s.now - s.days * 24 * HOUR;
    const items = Object.entries(telemetryMetrics).flatMap(([metric, meta]) => {
      const points = telemetrySeries(archive, metric as TelemetryMetric).points.filter((p) => p.time >= since), known = points.filter((p) => p.value !== null);
      if (!known.length) return [];
      const v = known.map((p) => p.value as number);
      return [{ label: meta.label, value: `${v.at(-1)!.toFixed(meta.decimals)}${meta.unit.startsWith("/") ? "" : " "}${meta.unit}`, detail: `${Math.min(...v).toFixed(meta.decimals)} to ${Math.max(...v).toFixed(meta.decimals)}`, values: points.map((p) => p.value), unit: meta.unit, decimals: meta.decimals }];
    });
    return items.length ? trendList({ label: "Monitor readings", items }) : html`<p class="meta">No reading in the last ${s.days === 1 ? "24 hours" : "7 days"}.</p>`;
  }
  function heardBy(s: Page) {
    const w = answerWords(s.heardBy, "which gateways hear it");
    if (w || s.heardBy.state !== "ready") return w ? unanswered(w, askHeardBy) : nothing;
    const view = reachOfView(s.heardBy.value);
    return html`${view.gateways.length ? html`<div class="feed">${view.gateways.map((g) => feedItem({ dense: true, level: 3, title: html`<bdi>${g.name}</bdi>`, href: nodeUrl(state, g.key), trailing: g.hops }))}</div>` : html`<p>${view.title}</p>`}
      ${view.lines.length ? html`<p class="node-chips">${view.lines.map((l) => badge(l, { tone: "muted", dot: false }))}</p>` : nothing}`;
  }

  // ---- The map: one instance; new data updates its source ----
  let map: SierraGeoMap | undefined, drawn = "";
  store.subscribe((s) => {
    const host = ctx.root.querySelector<HTMLElement>("#node-map"), d = derived(s);
    if (!host) { map?.remove(); map = undefined; drawn = ""; return; }
    let features: any[] = [];
    if (d.hears && d.receiver) {
      const places = positions(s);
      const seen = { ...d.hears, at: d.at, nodes: d.hears.nodes.map((n) => ({ ...n, at: places.get(nodeKey(n.id)) })) };
      features = d.at ? mapFeatures(seen) : seen.nodes.filter((n) => n.at).map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: n.at }, properties: { id: n.id, node: n.id, label: n.name.replace(/^SIERRA /, ""), tone: strengthTone[linkStrength(n.snr)], radius: 7, z: 5, focus: true } }));
    } else if (d.at) features = [{ type: "Feature", geometry: { type: "Point", coordinates: d.at }, properties: { label: d.name.replace(/^SIERRA /, ""), tone: "green", z: 5, focus: true } }, ...neighbourFeatures(d.at, d.around, s.now)];
    const now = JSON.stringify(features.map((f) => [f.properties, f.geometry.coordinates]));
    host.hidden = !features.length;
    if (!features.length) return;
    const fc = { type: "FeatureCollection" as const, features };
    if (!map) {
      map = createGeoMap({ label: d.receiver ? "The repeaters this gateway hears" : "This radio and its neighbors", data: fc as any, basemap: true, fitFocus: true, labels: true, featureList: false,
        card: (f) => { const p = f.properties ?? {}, k = nodeKey(String(p.key ?? p.node ?? "")); return html`<div class="mesh-card"><p class="mesh-card__title"><bdi>${p.label}</bdi></p>${k && k !== key ? html`<p class="mesh-card__more">${link(k, "Open this node")}</p>` : nothing}</div>`; } });
      host.replaceChildren(map);
    } else if (now !== drawn) map.data = fc as any;
    drawn = now;
  }, { signal });
  signal.addEventListener("abort", () => { map?.remove(); map = undefined; });
  /** Where the nodes a gateway hears are: from the mesh layer, read once for it. */
  let placed = new Map<string, [number, number]>();
  const positions = (_: Page) => placed;

  // The name is a stranger's text: only the site's own ending is kept from the title there is.
  const ending = document.title.slice(document.title.lastIndexOf("·"));
  const paintTitle = () => { document.title = `${derived(store.get()).name} ${ending}`; };
  store.subscribe(paintTitle, { signal });
  ctx.root.addEventListener("grid:trail", paintTitle, { signal });

  // ---- Reads: the page is up at once and each fills in ----
  const readDelivery = async () => {
    const week = weekOf(Date.now()), d = await data(client.getMeshDelivery({ bucket: "HOUR", from: new Date(week[0]).toISOString(), to: new Date(week.at(-1)! + HOUR).toISOString() }, { signal }));
    whole = week; deliveryAt = Date.now();
    return d;
  };
  void read("report", () => data(client.getEvent(id)));
  const readArchive = async () => { const at = Date.now(), a = await data(client.getMeshTelemetry({ node: key, from: new Date(weekOf(at)[0]).toISOString(), to: new Date(at).toISOString() })); archiveAt = at; return a; };
  void read("archive", readArchive);
  void read("links", () => data(client.listMeshLinks({ node: key } as Parameters<typeof client.listMeshLinks>[0])));
  // What else is read depends on whether this is a gateway, which the first answer to say so decides.
  let followed: boolean | undefined;
  const follow = () => {
    const gateway = !!derived(store.get()).receiver;
    if (signal.aborted || followed === gateway) return;
    followed = gateway;
    void read("packets", () => data(client.listMeshPackets({ limit: gateway ? 100 : 500, from: new Date(Date.now() - DAYS * 24 * HOUR).toISOString(), ...(gateway ? {} : { kind: "ADVERT" as const }) }, { signal })).then((r) => r.packets));
    if (!gateway) return askHeardBy();
    askHears();
    void data(client.getMapLayer(state.place, "mesh_node")).then((layer: any) => {
      if (signal.aborted) return;
      placed = new Map(layer.features.filter((f: any) => f.geometry?.type === "Point" && f.properties?.mesh?.publicKey).map((f: any) => [String(f.properties.mesh.publicKey).toLowerCase(), f.geometry.coordinates]));
      store.set({ now: Date.now() });
    }, () => {});
  };
  void read("delivery", readDelivery).then(follow);
  // Kept up while it is open: "Active" and "Listening" are about now. A refresh that fails keeps what was read, with its time.
  const again = (name: "report" | "delivery" | "archive", get: () => Promise<unknown>) => { if (!document.hidden) void get().then((value) => { if (!signal.aborted) store.set({ [name]: { state: "ready", value }, ...(name === "report" ? { now: Date.now(), old: false } : {}) } as unknown as Partial<Page>); if (name === "delivery") follow(); },
    () => { if (!signal.aborted && name === "report") store.set({ old: Date.now() - store.get().now > LAYERS_STALE_MS }); }); };
  const report = () => again("report", () => data(client.getEvent(id))), delivery = () => again("delivery", readDelivery), archive = () => again("archive", readArchive);
  const timers = [setInterval(report, 60_000), setInterval(delivery, 600_000), setInterval(archive, 600_000)];
  document.addEventListener("visibilitychange", () => { report(); delivery(); archive(); }, { signal });
  signal.addEventListener("abort", () => timers.forEach(clearInterval));
}
