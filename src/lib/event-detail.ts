/** Readable report details using published, state-driven DS regions/elements. */
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { defineDataDiff, type DataDiffProps } from "@sierragridteam/design-system/lib/data-diff";
import { defineGeoMap, type GeoMapProps } from "@sierragridteam/design-system/lib/geo-map";
import { callout, closeLink, progress, propertyList, recordHeader, segmented, stat, timeline, trendList, type PropertyItem, badge } from "@sierragridteam/design-system/lib/ui";
import { firstSaved, genericTimeline, nearPlace, readingCalls, reportProfile } from "./report-profile";
import { defineSparkline } from "@sierragridteam/design-system/lib/sparkline";
import type { V1MeshTelemetryArchive } from "@sierragridteam/sdk";
import { telemetryMetrics, telemetrySeries, type TelemetryMetric } from "./mesh-telemetry";
import { HEARD_BY_NOTE, answerWords, reachOfView, readWithRetry, windowText, type Answer, type ReachOf } from "./mesh-reach";
import { neighbourFacts, neighbourFeatures, neighbourStat, neighbours, type Neighbour, type NodeLinks } from "./mesh-neighbours";
import { data, makeContext, type Context } from "./context";
import { fmt } from "./render";
import { changeView, stateUrl } from "./state";
import { changeValues, humanize, identifierList, isReading, reportChanges, reportFields, reportTitle, typeLabel, versionTotal, type Report, type Revision } from "./event-model";
export { identifierList };

/** A report's position when its shape is a single point. */
const pointOf = (report: Report): [number, number] | undefined => {
  const g = report.geometry?.object as { type?: string; coordinates?: unknown } | undefined;
  const c = g?.type === "Point" && Array.isArray(g.coordinates) ? g.coordinates : undefined;
  return c && typeof c[0] === "number" && typeof c[1] === "number" ? [c[0], c[1]] : undefined;
};
export const severityTone = (value: string) => ["SEVERE", "EXTREME"].includes(value) ? "alarm" as const : value === "MODERATE" ? "elevated" as const : "muted" as const;
const displayValue = (value: string) => /^\d{4}-\d\d-\d\dT/.test(value) ? fmt(value) : value;
/** One side of a change: a list stays a list (the diff draws its entries as identifier pills), text is formatted. */
const changeSide = (value: string | string[]) => (typeof value === "string" ? displayValue(value) : value);
const diffProps = (revision: Revision, previous: Revision): DataDiffProps => ({
  label: `Update ${revision.revision} · ${fmt(revision.observedAt || revision.ingestedAt)}`,
  count: false,
  changes: reportChanges(previous.event, revision.event).map(change => {
    const sides = changeValues(change);
    return { path: change.label.replace(/^(Metadata|Properties|Attributes) · /i, ""), kind: change.kind as "added" | "removed" | "changed", before: changeSide(sides.before), after: changeSide(sides.after) };
  }),
});
const factItem = ([label, value]: [string, string]): PropertyItem => {
  const ids = identifierList(value);
  return ids ? { label, identifiers: ids } : { label, value: displayValue(value) };
};
/** Coordinates are already on the map; they are not details a reader scans. */
const coordinate = /^(lat|lng|lon|long|latitude|longitude)$/i;
/** "Telemetry · Admin · Battery volts" → group "Telemetry · Admin", label "Battery volts". */
const groupFields = (fields: [string, string][]) => {
  const groups = new Map<string, PropertyItem[]>([["", []]]);
  for (const [key, value] of fields) {
    const parts = key.split(" · "), label = parts.pop()!;
    // Container names from the source ("Metadata", "Properties") say nothing; keep those fields ungrouped.
    const group = /^(metadata|properties|attributes|details|fields|data)$/i.test(parts.join(" · ")) ? "" : parts.join(" · ");
    if (coordinate.test(label)) continue;
    groups.set(group, [...(groups.get(group) ?? []), factItem([label, value])]);
  }
  // Ungrouped details first, then named groups; empty groups disappear.
  return [...groups].filter(([, items]) => items.length);
};
/** Recent revisions show in full; older ones fold away (a mesh node can have hundreds). */
const recentUpdates = 5;
/** A titled card grouping one section of the report. */
const block = (title: string, body: unknown, actions?: unknown) => html`<section class="card report-block">${actions ? html`<div class="report-block__head"><h3>${title}</h3>${actions}</div>` : html`<h3>${title}</h3>`}${body}</section>`;
/** A report's own history shows its readings too; lists of revisions elsewhere show changes. */
const EVERY_KIND: ("CHANGE" | "READING")[] = ["CHANGE", "READING"];
export type DetailClose = { href: () => string; onClose: () => void };

/** A mesh node's monitor telemetry for the Measurements card. */
type Telemetry = { key: string; days: 1 | 7; archive?: V1MeshTelemetryArchive; loading: boolean; error: string };
type Related = { event: Report; rule: string; confidence: string; reason: string };
/** A mesh node's observed links, for its neighbours on the map. `key` is the node they were read for. */
type Links = { key: string; result?: NodeLinks; failed?: boolean };
/** Which gateways hear a mesh node's announcements. `key` is the node it was read for. */
type HeardBy = { key: string; answer: Answer<ReachOf> };
type DetailState = { heardBy: HeardBy; links: Links; related: Related[]; report?: Report; revision: string; revisions: Revision[]; next: string; loading: boolean; historyLoading: boolean; moreLoading: boolean; error: string; historyError: string; tel: Telemetry };
export function reportDetail(ctx: Context, host: HTMLElement, close?: DetailClose) {
  defineDataDiff(); defineGeoMap(); defineSparkline();
  const store = createStore<DetailState>({ heardBy: { key: "", answer: { state: "loading" } }, links: { key: "" }, related: [], revision: "", revisions: [], next: "", loading: false, historyLoading: false, moreLoading: false, error: "", historyError: "", tel: { key: "", days: 1, loading: false, error: "" } });
  let lifetime: AbortController | undefined;
  let request = ctx;
  const sourceFields = (report: Report) => Object.entries(reportFields(report)).filter(([key]) => !["Status", "Severity", "Headline", "Summary", "Area", "Original report"].includes(key));
  // The pin is labelled with where exactly (cross streets, place), so the map answers "where" on its own.
  const mapProps = (report: Report, place?: string, around: Neighbour[] = []): GeoMapProps => {
    const geometry = report.geometry!.object as GeoMapProps["data"]["features"][number]["geometry"];
    const pin = { type: "Feature" as const, geometry, properties: { kind: "subject", label: place || (report.areaLabel || report.headline).split(/, near /i)[0], tone: severityTone(report.severity) === "alarm" ? "alarm" : "green", z: 5, focus: true } };
    const at = pointOf(report);
    const extra = at ? neighbourFeatures(at, around) : [];
    if (!extra.length) return { label: "Reported event location", compact: true, basemap: true, featureList: false, selectable: false, labels: "selected", selected: 0, data: { type: "FeatureCollection", features: [pin] } };
    // A node with neighbours: the pin, a line to each neighbour that shares a position, and a card for the one chosen.
    // The same nodes are listed under Related, so the map needs no list of its own.
    const byKey = new Map(around.map(n => [n.key, n]));
    return {
      label: "This node, its neighbors and the links observed between them", basemap: true, featureList: false, selectable: true, labels: true, fitFocus: true,
      data: { type: "FeatureCollection", features: [pin, ...extra] },
      card: feature => {
        const n = byKey.get(String(feature.properties?.key ?? ""));
        if (!n) return nothing;
        return html`<div class="mesh-card">
          <p class="mesh-card__title">${n.name}</p>
          <p class="mesh-card__status">Neighbor${n.type ? ` · ${humanize(n.type).toLowerCase()}` : ""}</p>
          <dl class="mesh-card__facts">${neighbourFacts(n, Date.now()).map(f => html`<div><dt>${f.label}</dt><dd>${f.value}</dd></div>`)}</dl>
          <p class="mesh-card__more"><a href=${stateUrl({ ...ctx.state, topic: "events", layer: "ALL", eventStatus: "all", record: `meshcore:${n.key}`, revision: "", autoSelect: true })}>Open this node</a></p>
        </div>`;
      },
    };
  };
  region(host, store, s => {
    const report = s.report;
    if (!report) return html`${s.error ? callout(s.error, { tone: "brass" }) : s.loading ? html`<p role="status">Loading report…</p>` : nothing}`;
    const attribution = report.provenance.attribution || report.provenance.sourceName || "Source not supplied";
    const sourceUrl = report.provenance.sourceUrl || report.canonicalUrl;
    const fields = sourceFields(report);
    const ordered = [...s.revisions].sort((a, b) => Number(b.revision) - Number(a.revision));
    const version = (revision: Revision, index: number) => {
      const previous = ordered[index + 1], changes = previous ? diffProps(revision, previous) : undefined;
      const label = `Update ${revision.revision} · ${fmt(revision.observedAt || revision.ingestedAt)}`;
      // A reading was saved because the source was checked and its answer held.
      if (isReading(revision)) return html`<article class=${`report-version${String(revision.revision) === s.revision ? " is-selected" : ""}`}>
        <p class="ds-diff-label">Reading ${revision.revision} · ${fmt(revision.observedAt || revision.ingestedAt)}</p>
        <p class="meta">Checked; the answer did not change.${readingCalls(revision, previous).map(call => call.message ? ` “${call.message}”` : "")}</p>
      </article>`;
      return html`<article class=${`report-version${String(revision.revision) === s.revision ? " is-selected" : ""}`}>
        ${changes?.changes.length ? html`<sierra-data-diff .props=${changes}></sierra-data-diff>` : !previous && !s.next ? html`<p class="ds-diff-label">First saved · ${fmt(revision.ingestedAt || revision.observedAt)}</p>` : html`<p class="ds-diff-label">${label}</p><p class="meta">${previous ? "No change to the displayed report details." : "Oldest loaded update. Load earlier updates to compare."}</p>`}
      </article>`;
    };
    // The whole history is in hand only once it has loaded, without error, to its last page.
    const profile = reportProfile(report, s.revisions, Date.now(), { complete: !s.historyLoading && !s.historyError && !s.next });
    const moments = profile ?? genericTimeline(report, s.revisions);
    const reported = moments.timeline.find(m => m.label === "Reported");
    const linkedSource = /^https?:\/\//.test(sourceUrl) ? html`<a href=${sourceUrl} target="_blank" rel="noopener noreferrer">${attribution} ↗</a>` : attribution;
    // Neighbours describe the mesh now, so they are not drawn on an old revision of the node.
    const meshKey = !s.revision ? report.mesh?.publicKey?.toLowerCase() : undefined;
    const links = meshKey && s.links.key === meshKey ? s.links : undefined;
    const around = meshKey && links?.result ? neighbours(meshKey, links.result, pointOf(report)) : [];
    // The count sits with the node's other mesh facts; the map stays a map.
    const neighbourLine = !meshKey || !links ? undefined
      : links.failed ? "Could not be loaded"
      : links.result ? neighbourStat(around, links.result.window, !!pointOf(report)) : undefined;
    const details = profile
      ? profile.sections.map(section => block(section.title, propertyList({ label: section.title, items: section.title === "Mesh activity" && neighbourLine ? [...section.items, { label: "Neighbors", value: neighbourLine }] : section.items })))
      : fields.length ? [block("Details", html`${groupFields(fields).map(([group, items]) => html`${group ? html`<h4 class="kicker report-group">${group}</h4>` : nothing}${propertyList({ label: group || "Details", items })}`)}`)] : [];
    const heardByCard = meshKey && s.heardBy.key === meshKey ? heardBy(s.heardBy) : nothing;
    const telemetryCard = report.mesh && (report.mesh.telemetry as { admin?: unknown } | undefined)?.admin ? measurements(s.tel) : nothing;
    const timelineCard = block(moments.timelineDay ? `Timeline · ${moments.timelineDay}` : "Timeline", html`${timeline({ label: "Report timeline", items: moments.timeline })}<p class="meta report-legend"><span class="report-legend__source"></span>Source event <span class="report-legend__system"></span>Grid record</p>`);
    // What the service links to this report (a fire and its evacuations, an outage in a storm), strongest link first.
    const rank = (r: Related) => ["RELATION_HIGH", "RELATION_MEDIUM", "RELATION_LOW", "RELATION_CONTEXT"].indexOf(r.confidence);
    const related = [...s.related].sort((a, b) => (rank(a) < 0 ? 9 : rank(a)) - (rank(b) < 0 ? 9 : rank(b)) || Number(b.event.status === "ACTIVE") - Number(a.event.status === "ACTIVE"));
    const relatedRow = (r: Related) => html`<li>
      <a href=${stateUrl({ ...ctx.state, topic: "events", layer: "ALL", eventStatus: "all", record: r.event.id, revision: "", autoSelect: true })}>${reportTitle(r.event)}</a>
      <span class="meta">${typeLabel(r.event.layer)} · ${humanize(r.event.status)}${r.reason ? html` · ${r.reason}` : nothing}</span>
    </li>`;
    // A well-connected mesh node has dozens of neighbours: the first few, the rest one click away.
    const shownRelated = report.mesh ? 8 : 6;
    const relatedCard = related.length ? block(report.mesh ? "Related nodes" : "Related", html`<ul class="report-related">${related.slice(0, shownRelated).map(relatedRow)}</ul>
      ${related.length > shownRelated ? html`<details class="report-older"><summary>Show ${related.length - shownRelated} more</summary><ul class="report-related">${related.slice(shownRelated).map(relatedRow)}</ul></details>` : nothing}`) : nothing;
    const total = versionTotal(report, ordered.length);
    const versionsLink = html`<a href="#report-versions" @click=${(event: MouseEvent) => { event.preventDefault(); host.querySelector("#report-versions")?.scrollIntoView({ block: "start" }); }}>${total === 1 ? "1 version" : `${total} versions`}</a>`;
    // Known only when revision 1 is loaded: the oldest loaded revision of a longer history is not the first save.
    const savedFirst = firstSaved(s.revisions, report);
    const original = profile?.originalNote ? "" : report.description || profile?.original?.text || "", long = original.length > 320;
    const fullOriginal = report.description ? undefined : profile?.original?.full;
    const raw = (summary: string) => html`<details class="report-original"><summary>${summary}</summary><p class="report-quote report-quote--long">${original}</p></details>`;
    // The source's own words, as published; long bulletins fold after a preview.
    const originalCard = block("Original report", html`${original
      ? long ? html`<p class="report-quote report-quote--long">${original.slice(0, 280).trimEnd()}…</p>${raw("Show full report")}` : html`<p class="report-quote">${original}</p>`
      : html`<p class="meta">${profile?.originalNote ?? "The source supplied no narrative."}</p>`}${fullOriginal ? html`<details class="report-original"><summary>Call transcript</summary><p class="report-quote report-quote--long">${fullOriginal}</p></details>` : nothing}<p class="meta">${linkedSource}${Number.isFinite(savedFirst) ? html` · first saved by Grid ${fmt(savedFirst)}` : nothing} · ${versionsLink}</p>`);
    // The summary is the body of most reports (few carry much else), so it sits in a card in
    // the main column under the map rather than loose above it.
    const summaryCard = report.summary ? block("Summary", html`<p class="report-summary">${report.summary}</p>`) : nothing;
    const hasMain = !!(report.geometry?.object || report.summary || details.length);
    return html`<div class="report-detail">
      ${recordHeader({
        badges: [{ label: humanize(report.severity), tone: severityTone(report.severity) }, { label: humanize(report.status), dot: false }],
        tags: [typeLabel(report.layer), ...(s.revision ? [`Revision ${s.revision}`] : [])],
        title: (report.headline || "Untitled report").replace(/\.$/, ""),
        subtitle: [report.subhead?.trim(), profile?.subtitle ? [profile.subtitle, nearPlace(report.areaLabel)].filter(Boolean).join(" · ") : report.areaLabel].filter(Boolean).join(" · ") || undefined,
        meta: [attribution, profile?.when ?? (reported ? `Reported ${fmt(reported.datetime)}` : "Report time not supplied"), ...(profile?.identifiers ?? [])].join(" · "),
        actions: close ? closeLink(close.href(), { label: "Close report", onClose: close.onClose }) : undefined,
      })}
      ${s.revision ? html`<p class="report-history-label">Revision ${s.revision}. This describes the report then, not a current alert.</p>` : nothing}
      ${profile?.stats.length ? html`<div class="stats stats--compact">${profile.stats.map(item => stat({ label: item.label, value: item.value, sub: item.progress ? undefined : item.sub, extra: item.progress ? progress({ value: item.progress.value, label: item.label, text: item.progress.text }) : undefined }))}</div>` : nothing}
      ${hasMain ? html`<div class="columns columns--wide-narrow report-columns">
        <div class="report-main">
          ${report.geometry?.object ? html`<sierra-geo-map .props=${mapProps(report, profile?.place, around)}></sierra-geo-map>` : nothing}
          ${summaryCard}
          ${details}
        </div>
        <aside class="report-aside" aria-label="Measurements, timeline and original report">${telemetryCard}${heardByCard}${timelineCard}${relatedCard}${originalCard}</aside>
      </div>` : html`<div class="columns report-columns" aria-label="Timeline and original report">${telemetryCard}${heardByCard}${timelineCard}${relatedCard}${originalCard}</div>`}
      <section class="report-section report-history" id="report-versions"><h3>Revision history</h3>
        ${s.revision ? html`<p class="meta">Complete revision history, including revisions after the selected one.</p>` : nothing}
        <div class="report-versions">${repeat(ordered.slice(0, recentUpdates), revision => revision.revision, version)}</div>
        ${ordered.length > recentUpdates ? html`<details class="report-older" ?open=${ordered.slice(recentUpdates).some(r => String(r.revision) === s.revision)}>
          <summary>Show ${ordered.length - recentUpdates} earlier ${ordered.length - recentUpdates === 1 ? "revision" : "revisions"}</summary>
          <div class="report-versions">${repeat(ordered.slice(recentUpdates), revision => revision.revision, (revision, index) => version(revision, index + recentUpdates))}</div>
        </details>` : nothing}
        ${s.next ? html`<button class="btn btn--outline btn--sm" type="button" ?disabled=${s.moreLoading} @click=${loadOlder}>Load older revisions</button>` : nothing}
        ${s.historyLoading || s.historyError || s.next ? html`<p class="meta" role="status">${s.historyLoading ? "Loading revisions…" : s.historyError || `${ordered.length} of ${total} revisions loaded.`}</p>` : nothing}
      </section>
      <footer class="report-source meta">Grid record <code>${report.id}</code></footer>
    </div>`;
  }, { signal: ctx.signal });

  /** Every monitor measurement over 24 hours or 7 days, as small multiples. */
  function measurements(t: Telemetry) {
    const now = Date.now();
    const reporters = t.archive ? [...new Set(t.archive.samples.map(sample => sample.reading.reporterId).filter(Boolean))].join(", ") : "";
    const cadence = Number(t.archive?.cadenceSeconds);
    const items = t.archive ? Object.entries(telemetryMetrics).flatMap(([metric, meta]) => {
      const series = telemetrySeries(t.archive!, metric as TelemetryMetric);
      if (!series.points.some(p => p.value !== null)) return [];
      const fixed = (v: number) => v.toFixed(meta.decimals);
      const detail = series.summary
        ? series.isRate ? `mean ${fixed(series.summary.value)}/min` : `${series.summary.value > 0 ? "+" : series.summary.value < 0 ? "−" : "±"}${fixed(Math.abs(series.summary.value))} over ${t.days === 1 ? "24 h" : "7 days"}`
        : undefined;
      return [{ label: meta.label, value: series.latest === undefined ? "—" : `${fixed(series.latest)}${meta.unit.startsWith("/") ? "" : " "}${meta.unit}`, detail, values: series.points.map(p => p.value), unit: meta.unit, decimals: meta.decimals }];
    }) : [];
    const period = segmented({ name: "measure-days", label: "Period", options: [{ value: "1", label: "24 h" }, { value: "7", label: "7 days" }], value: String(t.days), onChange: v => setTelemetry({ days: v === "7" ? 7 : 1 }) });
    return block("Measurements", html`
      ${t.error ? html`<p class="meta" role="status">${t.error}</p>`
        : !t.archive ? html`<p class="meta" role="status">Loading measurements…</p>`
        : items.length ? html`${trendList({ label: `Measurements, last ${t.days === 1 ? "24 hours" : "7 days"}`, items })}
          <p class="meta">Rates are averages between monitor reports. ${reporters ? `Read by ${reporters}` : "Monitor readings"}${cadence > 0 ? ` about every ${Math.round(cadence / 60)} min` : ""}; kept since ${fmt(t.archive.coverage?.from)}.${t.archive.truncated ? " Partial: narrow the period." : ""}</p>`
        : html`<p class="meta">No monitor readings in the last ${t.days === 1 ? "24 hours" : "7 days"} (as of ${fmt(now)}).</p>`}`, period);
  }
  function setTelemetry(change: Partial<Pick<Telemetry, "days">>) {
    const t = store.get().tel;
    store.set({ tel: { ...t, ...change } });
    if (change.days && change.days !== t.days) void loadTelemetry();
  }
  /**
   * Which gateway radios heard this node's announcements, and through how many repeaters. Each gateway leads to what it
   * hears. Worded in `mesh-reach.ts`: a busy or failed read is said as that, and an empty answer is not "out of reach".
   */
  function heardBy(h: HeardBy) {
    const words = answerWords(h.answer, "which gateways hear this node");
    if (words || h.answer.state !== "ready")
      return block("Heard by gateways", html`<div class="report-heard" role="status"><p class="meta">${words?.text ?? ""}</p>${words?.retry ? html`<button type="button" class="btn btn--outline btn--sm" @click=${() => void loadHeardBy(true)}>Try again</button>` : nothing}</div>`);
    const view = reachOfView(h.answer.value);
    const gatewayUrl = (key: string) => stateUrl({ ...changeView(ctx.state, "reach"), gateway: key, node: "", compare: "", timeExplicit: false });
    return block("Heard by gateways", html`<div class="report-heard">
      ${view.gateways.length ? html`<ul class="report-heard__list">${view.gateways.map(g => html`<li><a href=${gatewayUrl(g.key)}><bdi>${g.name}</bdi></a><span>${g.hops} · ${g.adverts.toLocaleString("en-US")} ${g.adverts === 1 ? "announcement" : "announcements"}</span></li>`)}</ul>`
        : html`<p class="report-heard__answer">${view.title}</p>`}
      ${view.lines.length ? html`<p class="report-heard__chips">${view.lines.map(line => badge(line, { tone: "muted", dot: false }))}</p>` : nothing}
      <p class="meta">${HEARD_BY_NOTE} ${windowText(h.answer.value)}</p></div>`);
  }
  /** Read once per node, when its report opens; a busy service is waited for a bounded number of times, and a node the reader has left stops asking. */
  async function loadHeardBy(again = false) {
    const key = store.get().report?.mesh?.publicKey?.toLowerCase(), active = request;
    if (!key || (!again && store.get().heardBy.key === key)) return;
    store.set({ heardBy: { key, answer: { state: "loading" } } });
    const mine = () => !active.signal.aborted && store.get().heardBy.key === key;
    const sleep = (ms: number) => new Promise<void>(done => { const timer = setTimeout(done, ms); active.signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); });
    const answer = await readWithRetry(() => data(active.client.getMeshReachOf({ node: key }, { signal: active.signal })), { sleep, aborted: () => !mine(), onWait: waiting => { if (mine()) store.set({ heardBy: { key, answer: { state: "loading", waiting } } }); } });
    if (mine()) store.set({ heardBy: { key, answer: answer as Answer<ReachOf> } });
  }
  /** A mesh node's links, read once per node: its neighbours for the map. */
  async function loadLinks() {
    const key = store.get().report?.mesh?.publicKey?.toLowerCase(), active = request;
    if (!key || store.get().links.key === key) return;
    store.set({ links: { key } });
    try {
      const result = await data(active.client.listMeshLinks({ node: key } as Parameters<typeof active.client.listMeshLinks>[0]));
      if (!active.signal.aborted && store.get().links.key === key) store.set({ links: { key, result: result as unknown as NodeLinks } });
    } catch { if (!active.signal.aborted && store.get().links.key === key) store.set({ links: { key, failed: true } }); }
  }
  async function loadTelemetry() {
    const s = store.get(), key = s.report?.mesh?.publicKey, active = request;
    if (!key) return;
    const days = s.tel.days, now = Date.now();
    store.set({ tel: { ...s.tel, key, archive: s.tel.key === key ? s.tel.archive : undefined, loading: true, error: "" } });
    try {
      const archive = await data(active.client.getMeshTelemetry({ node: key, from: new Date(now - days * 86_400_000).toISOString(), to: new Date(now).toISOString() }));
      if (!active.signal.aborted && store.get().tel.key === key && store.get().tel.days === days) store.set({ tel: { ...store.get().tel, archive, loading: false } });
    } catch {
      if (!active.signal.aborted) store.set({ tel: { ...store.get().tel, loading: false, archive: undefined, error: "Measurements could not load. Reload the page to try again." } });
    }
  }

  async function loadOlder() {
    const current = store.get(), active = request;
    if (!current.report || !current.next || current.moreLoading) return;
    store.set({ moreLoading: true });
    try {
      const result = await data(active.client.getEventHistory(current.report.id, { pageSize: 50, pageToken: current.next, kind: EVERY_KIND }));
      if (!active.signal.aborted) store.set({ revisions: [...current.revisions, ...result.revisions], next: result.nextPageToken, historyError: "" });
    } catch { if (!active.signal.aborted) store.set({ historyError: "Older revisions could not load. Try again." }); }
    finally { if (!active.signal.aborted) store.set({ moreLoading: false }); }
  }
  return async (id: string, revision = "", seed?: Report) => {
    lifetime?.abort(); lifetime = new AbortController();
    const signal = AbortSignal.any([ctx.signal, lifetime.signal]);
    const active = request = makeContext(ctx.root, { ...ctx.state }, signal);
    store.set({ heardBy: { key: "", answer: { state: "loading" } }, links: { key: "" }, tel: { key: "", days: store.get().tel.days, loading: false, error: "" }, related: [], report: seed, revision, revisions: [], next: "", loading: !!id, historyLoading: !!id, moreLoading: false, error: "", historyError: "" });
    if (!id) return;
    // Related reports and the shape (lists are read without shapes) fill in when they arrive.
    void data(active.client.listRelatedEvents(id)).then(r => { if (!signal.aborted) store.set({ related: r.related as unknown as Related[] }); }, () => {});
    if (seed && !revision && !seed.geometry?.object && (seed.geometry as { bbox?: unknown } | null | undefined)?.bbox)
      void data(active.client.getEvent(id)).then(full => { const now = store.get().report; if (!signal.aborted && now?.id === id) store.set({ report: { ...now, geometry: full.geometry } }); }, () => {});
    // A node's measurements do not wait for its history.
    if (seed?.mesh && (seed.mesh.telemetry as { admin?: unknown } | undefined)?.admin) void loadTelemetry();
    if (seed?.mesh && !revision) { void loadLinks(); void loadHeardBy(); }
    const historyPromise = data(active.client.getEventHistory(id, { pageSize: 50, kind: EVERY_KIND })).then(value => ({ ok: true as const, value }), () => ({ ok: false as const }));
    if (!seed && !revision) {
      try { const report = await data(active.client.getEvent(id)); if (!signal.aborted) store.set({ report }); }
      catch { if (!signal.aborted) store.set({ error: "This report could not be loaded. Your selection is retained; reload the page to try again." }); }
    }
    const result = await historyPromise;
    if (signal.aborted) return;
    let revisions = result.ok ? result.value.revisions : [], next = result.ok ? result.value.nextPageToken : "";
    let historyError = result.ok ? "" : "Revisions could not load. Reload the page to retry.";
    if (revision && !seed) {
      for (let page = 0; next && !revisions.some(r => String(r.revision) === revision) && page < 20; page++) {
        try {
          const older = await data(active.client.getEventHistory(id, { pageSize: 100, pageToken: next, kind: EVERY_KIND }));
          if (signal.aborted) return;
          revisions.push(...older.revisions); next = older.nextPageToken;
        } catch { historyError = "Some revisions could not load."; break; }
      }
      store.set({ report: revisions.find(r => String(r.revision) === revision)?.event });
    }
    if (!store.get().report) store.set({ error: "The selected revision could not load. Your selection is retained; reload the page to try again." });
    store.set({ revisions, next, historyError, loading: false, historyLoading: false });
    const loaded = store.get().report;
    if (loaded?.mesh && (loaded.mesh.telemetry as { admin?: unknown } | undefined)?.admin && !store.get().tel.archive && !store.get().tel.loading) void loadTelemetry();
    if (loaded?.mesh && !revision) { void loadLinks(); void loadHeardBy(); }
  };
}
