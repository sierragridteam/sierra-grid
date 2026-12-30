/** Readable report details using published, state-driven DS regions/elements. */
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { defineDataDiff, type DataDiffProps } from "@sierragridteam/design-system/lib/data-diff";
import { defineGeoMap, type GeoMapProps } from "@sierragridteam/design-system/lib/geo-map";
import { callout, closeLink, progress, propertyList, recordHeader, recordLayout, recordSection, stat, timeline, type PropertyItem } from "@sierragridteam/design-system/lib/ui";
import { firstSaved, genericTimeline, nearPlace, readingCalls, reportProfile } from "./report-profile";
import { data, makeContext, type Context } from "./context";
import { fmt } from "./render";
import { recordUrl } from "./state";
import { changeValues, humanize, identifierList, isReading, reportChanges, reportFields, reportTitle, typeLabel, versionTotal, type Report, type Revision } from "./event-model";
export { identifierList };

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
const block = (title: string, body: Parameters<typeof recordSection>[1]) => recordSection({ title }, body);
/** A report's own history shows its readings too; lists of revisions elsewhere show changes. */
const EVERY_KIND: ("CHANGE" | "READING")[] = ["CHANGE", "READING"];
export type DetailClose = { href: () => string; onClose: () => void };

type Related = { event: Report; rule: string; confidence: string; reason: string };
type DetailState = { related: Related[]; report?: Report; revision: string; revisions: Revision[]; next: string; loading: boolean; historyLoading: boolean; moreLoading: boolean; error: string; historyError: string };
export function reportDetail(ctx: Context, host: HTMLElement, close?: DetailClose) {
  defineDataDiff(); defineGeoMap();
  const store = createStore<DetailState>({ related: [], revision: "", revisions: [], next: "", loading: false, historyLoading: false, moreLoading: false, error: "", historyError: "" });
  let lifetime: AbortController | undefined;
  let request = ctx;
  const sourceFields = (report: Report) => Object.entries(reportFields(report)).filter(([key]) => !["Status", "Severity", "Headline", "Summary", "Area", "Original report"].includes(key));
  // The pin is labelled with where exactly (cross streets, place), so the map answers "where" on its own.
  const mapProps = (report: Report, place?: string): GeoMapProps => {
    const geometry = report.geometry!.object as GeoMapProps["data"]["features"][number]["geometry"];
    const pin = { type: "Feature" as const, geometry, properties: { kind: "subject", label: place || (report.areaLabel || report.headline).split(/, near /i)[0], tone: severityTone(report.severity) === "alarm" ? "alarm" : "green", z: 5, focus: true } };
    return { label: "Reported event location", compact: true, basemap: true, featureList: false, selectable: false, labels: "selected", selected: 0, data: { type: "FeatureCollection", features: [pin] } };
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
    const names = (list: string[]) => html`<ul class="report-names">${list.map(name => html`<li>${name}</li>`)}</ul>`;
    // A regional alert can name thirty areas: the first few, the rest one click away.
    const named = (list: string[], shown = list.length) => list.length > shown + 1 ? html`${names(list.slice(0, shown))}<details class="report-older"><summary>Show ${list.length - shown} more</summary>${names(list.slice(shown))}</details>` : names(list);
    const details = profile
      ? profile.sections.map(section => block(section.title, propertyList({ label: section.title, items: section.items.map(({ list, shown, ...item }) => list ? { ...item, value: named(list, shown) } : item) })))
      : fields.length ? [block("Details", html`${groupFields(fields).map(([group, items]) => html`${group ? html`<h4 class="kicker report-group">${group}</h4>` : nothing}${propertyList({ label: group || "Details", items })}`)}`)] : [];
    const timelineCard = block(moments.timelineDay ? `Timeline · ${moments.timelineDay}` : "Timeline", html`${timeline({ label: "Report timeline", items: moments.timeline })}<p class="meta report-legend"><span class="report-legend__source"></span>Source event <span class="report-legend__system"></span>Grid record</p>`);
    // What the service links to this report (a fire and its evacuations, an outage in a storm), strongest link first.
    const rank = (r: Related) => ["RELATION_HIGH", "RELATION_MEDIUM", "RELATION_LOW", "RELATION_CONTEXT"].indexOf(r.confidence);
    const related = [...s.related].sort((a, b) => (rank(a) < 0 ? 9 : rank(a)) - (rank(b) < 0 ? 9 : rank(b)) || Number(b.event.status === "ACTIVE") - Number(a.event.status === "ACTIVE"));
    const relatedRow = (r: Related) => html`<li>
      <a href=${recordUrl(ctx.state, r.event.id)}>${reportTitle(r.event)}</a>
      <span class="meta">${typeLabel(r.event.layer)} · ${humanize(r.event.status)}${r.reason ? html` · ${r.reason}` : nothing}</span>
    </li>`;
    // A well-connected mesh node has dozens of neighbours: the first few, the rest one click away.
    const shownRelated = report.mesh ? 8 : 6;
    const relatedCard = related.length ? block(report.mesh ? "Related nodes" : "Related", html`<ul class="report-related">${related.slice(0, shownRelated).map(relatedRow)}</ul>
      ${related.length > shownRelated ? html`<details class="report-older"><summary>Show ${related.length - shownRelated} more</summary><ul class="report-related">${related.slice(shownRelated).map(relatedRow)}</ul></details>` : nothing}`) : nothing;
    const total = versionTotal(report, ordered.length);
    const versionsLink = html`<a href="#report-versions" @click=${(event: MouseEvent) => { event.preventDefault(); const box = host.querySelector("#report-versions"); box?.querySelector("details")?.setAttribute("open", ""); box?.scrollIntoView({ block: "start" }); }}>${total === 1 ? "1 version" : `${total} versions`}</a>`;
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
    const mapCard = report.geometry?.object ? html`<sierra-geo-map .props=${mapProps(report, profile?.place)}></sierra-geo-map>` : nothing;
    const older = ordered.slice(recentUpdates);
    const hasMain = !!(report.summary || details.length);
    // The order every record keeps: what it is, its figures, where it is, what is known, how it unfolded, then the saved versions.
    return recordLayout({
      class: "report-detail",
      header: recordHeader({
        badges: [{ label: humanize(report.severity), tone: severityTone(report.severity) }, { label: humanize(report.status), dot: false }],
        tags: [typeLabel(report.layer), ...(s.revision ? [`Revision ${s.revision}`] : [])],
        title: (report.headline || "Untitled report").replace(/\.$/, ""),
        subtitle: [report.subhead?.trim(), profile?.subtitle ? [profile.subtitle, nearPlace(report.areaLabel)].filter(Boolean).join(" · ") : report.areaLabel].filter(Boolean).join(" · ") || undefined,
        meta: [attribution, profile?.when ?? (reported ? `Reported ${fmt(reported.datetime)}` : "Report time not supplied"), ...(profile?.identifiers ?? [])].join(" · "),
        actions: close ? closeLink(close.href(), { label: "Close report", onClose: close.onClose }) : undefined,
      }),
      notice: s.revision ? html`<p class="report-history-label">Revision ${s.revision}. This describes the report then, not a current alert.</p>` : undefined,
      facts: profile?.stats.length ? html`${profile.stats.map(item => stat({ label: item.label, value: item.value, sub: item.progress ? undefined : item.sub, extra: item.progress ? progress({ value: item.progress.value, label: item.label, text: item.progress.text }) : undefined }))}` : undefined,
      lead: report.geometry?.object ? mapCard : undefined,
      main: hasMain ? html`${summaryCard}${details}` : html`${timelineCard}`,
      aside: hasMain ? html`${timelineCard}${relatedCard}${originalCard}` : html`${relatedCard}${originalCard}`,
      asideLabel: "Timeline, related reports and original report",
      raw: html`<section class="report-history" id="report-versions"><details class="report-older" ?open=${!!s.revision}><summary>Revision history · ${total === 1 ? "1 version" : `${total} versions`}</summary>
        ${s.revision ? html`<p class="meta">Complete revision history, including revisions after the selected one.</p>` : nothing}
        <div class="report-versions">${repeat(ordered.slice(0, recentUpdates), revision => revision.revision, version)}</div>
        ${older.length ? html`<details class="report-older" ?open=${older.some(r => String(r.revision) === s.revision)}>
          <summary>Show ${older.length} earlier ${older.length === 1 ? "revision" : "revisions"}</summary>
          <div class="report-versions">${repeat(older, revision => revision.revision, (revision, index) => version(revision, index + recentUpdates))}</div>
        </details>` : nothing}
        ${s.next ? html`<button class="btn btn--outline btn--sm" type="button" ?disabled=${s.moreLoading} @click=${loadOlder}>Load older revisions</button>` : nothing}
        ${s.historyLoading || s.historyError || s.next ? html`<p class="meta" role="status">${s.historyLoading ? "Loading revisions…" : s.historyError || `${ordered.length} of ${total} revisions loaded.`}</p>` : nothing}
      </details></section>
      <p class="report-source meta">Grid record <code>${report.id}</code>${profile?.codes ? html`<br>${profile.codes}` : nothing}</p>`,
    });
  }, { signal: ctx.signal });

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
    store.set({ related: [], report: seed, revision, revisions: [], next: "", loading: !!id, historyLoading: !!id, moreLoading: false, error: "", historyError: "" });
    if (!id) return;
    // Related reports and the shape (lists are read without shapes) fill in when they arrive.
    void data(active.client.listRelatedEvents(id)).then(r => { if (!signal.aborted) store.set({ related: r.related as unknown as Related[] }); }, () => {});
    if (seed && !revision && !seed.geometry?.object && (seed.geometry as { bbox?: unknown } | null | undefined)?.bbox)
      void data(active.client.getEvent(id)).then(full => { const now = store.get().report; if (!signal.aborted && now?.id === id) store.set({ report: { ...now, geometry: full.geometry } }); }, () => {});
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
  };
}
