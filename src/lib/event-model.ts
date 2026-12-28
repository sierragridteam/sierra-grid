/** Data-site browser semantics, adapted for Grid: reports, not API envelopes. */
import type { Context } from "./context";
import type { FeedItemProps } from "@sierragridteam/design-system/lib/ui";
import { regionalTime } from "./time.ts";
export type Report = Extract<Awaited<ReturnType<Context["client"]["getEvent"]>>, { notModified: false }>["data"];
export type Revision = Extract<Awaited<ReturnType<Context["client"]["getEventHistory"]>>, { notModified: false }>["data"]["revisions"][number];
export const eventTypes = [
  ["ALL", "All types"], ["WILDFIRE", "Wildfires"], ["ROAD_INCIDENT", "Roads"],
  ["WEATHER_ALERT", "Weather notices"], ["POWER", "Power"], ["EVACUATION", "Evacuations"],
  ["BURN_STATUS", "Burn day"], ["CHAIN_CONTROL", "Chain control"], ["ROAD_SEGMENT", "Road status"], ["MESH", "Mesh"],
] as const;
/** Layers with a name but no place in the type filter: their reports are in no place. */
const otherTypes: Record<string, string> = { SOURCE_HEALTH: "Source health" };
/**
 * Whether a report is something happening (an incident, an alert, a chain
 * requirement) rather than the standing state of a tracked thing (a monitored
 * road, a burn answer, a mesh node, a feed's health). The API says which
 * (`nature`); an API that predates the field says nothing, and then only mesh
 * nodes are taken as state, as Grid did before the field existed.
 */
export function isOccurrence(report: { nature?: string | null; layer: string }) {
  const said = report.nature && report.nature !== "EVENT_NATURE_UNSPECIFIED";
  return said ? report.nature !== "STATE" : report.layer !== "MESH";
}
/** A list of reports split into what is happening and what is standing state, with the kinds of the latter named. */
export function natureCounts(reports: { nature?: string | null; layer: string }[]) {
  const standing = reports.filter(report => !isOccurrence(report));
  return { occurrences: reports.length - standing.length, standing: standing.length, standingTypes: [...new Set(standing.map(report => typeLabel(report.layer)))] };
}
/** A revision saved because a reading confirmed the state, not because anything changed. */
/**
 * How many versions a report has: its revision number (revisions are numbered
 * from 1, changes and readings alike), which is all of them and not only the
 * page of history that happens to be loaded. Never fewer than are loaded, in
 * case the report shown is older than the history beside it.
 */
export const versionTotal = (report: { revision?: number | string | null }, loaded: number) => {
  const n = Number(report.revision);
  return Math.max(loaded, Number.isInteger(n) && n > 0 ? n : 0);
};
export const isReading = (revision?: { kind?: string } | null) => revision?.kind === "READING";
export const severityRank: Record<string, number> = { EXTREME: 4, SEVERE: 3, MODERATE: 2, MINOR: 1, INFO: 0 };
export const typeLabel = (type: string) => eventTypes.find(([id]) => id === type)?.[1] || otherTypes[type] || humanize(type);
export function humanize(value: string) {
  return value.replace(/^(BURN_PERMISSION_|BURN_DAY_|CALFIRE_|EVACUATION_LEVEL_)/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase().replace(/^./, c => c.toUpperCase());
}
export function reportTime(report: Report): number {
  // Match data-site ordering: the Grid receipt time is not a node's drifting clock.
  return Date.parse(report.ingestedAt || "") || 0;
}
export const newestFirst = (a: Report, b: Report) => reportTime(b) - reportTime(a) || a.id.localeCompare(b.id);
export const feedOrder = (a: Report, b: Report) =>
  (severityRank[b.severity] ?? -1) - (severityRank[a.severity] ?? -1) || newestFirst(a, b);
/**
 * The Overview's sentence. `reports` are the events (things that happen);
 * `standing` are the standing-state reports beside them (a monitored road, a
 * burn status). Standing state is not counted as an event, but one that is
 * severe counts in "N are severe": the list beside the sentence shows it, and
 * "2 are severe" beside four severe items read as a miscount (two closed
 * roads, 2026-11-19).
 */
export function headlineCounts(reports: Report[], truncated: boolean, place = "Ebbetts Pass Corridor", standing: Report[] = []) {
  const active = reports.filter(e => e.status === "ACTIVE").length;
  const scheduled = reports.filter(e => e.status === "SCHEDULED").length;
  const graded = [...reports, ...standing.filter(e => e.status === "ACTIVE")];
  const extreme = graded.filter(e => e.severity === "EXTREME").length;
  const severe = graded.filter(e => e.severity === "SEVERE").length;
  const total = reports.length;
  const count = `${truncated ? "At least " : ""}${total.toLocaleString()}`;
  const qualifier = scheduled ? "active or scheduled" : "active";
  const first = `${count} ${total === 1 ? "event is" : "events are"} ${qualifier} in ${place}.`;
  const second = extreme ? `${truncated ? "At least " : ""}${extreme} ${extreme === 1 ? "is" : "are"} extreme.`
    : severe ? `${truncated ? "At least " : ""}${severe} ${severe === 1 ? "is" : "are"} severe.`
    : truncated ? "More reports are available." : "None are rated severe or extreme.";
  return { first, second, active, scheduled, total, severe, extreme };
}
export function relativeTime(value: string | null | undefined, now = Date.now()) {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) return "Time not supplied";
  const delta = now - time;
  if (delta < -60000) return "Source time is ahead";
  const minutes = Math.max(0, Math.floor(delta / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

/**
 * A report's title in a list. Two alerts of one NWS product share a headline
 * (one "Winter Storm Warning" per elevation band); the API's subhead says what
 * is particular to each, and without it they are one row shown twice.
 */
export function reportTitle(report: { headline?: string; subhead?: string }) {
  const headline = (report.headline || "Untitled report").replace(/\.$/, ""), subhead = report.subhead?.trim();
  return subhead ? `${headline} · ${subhead}` : headline;
}

export function reportFeedProps(report: Report, href: string, revision?: Revision): FeedItemProps {
  const time = revision?.observedAt || revision?.ingestedAt || report.ingestedAt;
  const closure = report.status === "SCHEDULED" ? report.roadIncident?.closure : undefined;
  // A notice still to come says when it applies.
  const upcoming = report.status === "SCHEDULED" && report.weatherAlert && report.effective ? report : undefined;
  return {
    title: reportTitle(report), href,
    severity: { tone: ["SEVERE", "EXTREME"].includes(report.severity) ? "alarm" : report.severity === "MODERATE" ? "elevated" : "muted", label: humanize(report.severity) },
    tags: [typeLabel(report.layer), humanize(report.status)], place: report.areaLabel,
    when: revision ? `${regionalTime(time)} · Revision ${revision.revision}` : closure ? `${regionalTime(closure.plannedStart)} – ${regionalTime(closure.plannedEnd)}`
      : upcoming ? (upcoming.expires ? `${regionalTime(upcoming.effective)} – ${regionalTime(upcoming.expires)}` : `Starts ${regionalTime(upcoming.effective)}`) : undefined,
    received: revision ? undefined : relativeTime(time), receivedAt: time,
    source: (report.provenance.attribution || report.provenance.sourceName || "Source not supplied") + (report.enhancement?.fields.length ? " · Grid summary" : ""),
  };
}

// As in sierra-data's diff.js, compare consecutive saved versions, not the
// current event against every historical row. Only reader-facing fields enter
// this projection: receipt clocks and generated model I/O are not event changes.
export function reportFields(report: Report): Record<string, string> {
  const values: Record<string, string> = {};
  const add = (name: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    values[name] = typeof value === "number" ? value.toLocaleString("en-US", { maximumFractionDigits: 2 })
      : typeof value === "boolean" ? (value ? "Yes" : "No")
      : /^[A-Z][A-Z0-9_]+$/.test(String(value)) ? humanize(String(value)) : String(value);
  };
  add("Status", humanize(report.status)); add("Severity", humanize(report.severity));
  add("Headline", report.headline); add("Summary", report.summary); add("Area", report.areaLabel);
  // A feed's health report carries its error as its text as well: one change, listed once (as Error).
  if (!report.description || report.description.trim() !== report.sourceHealth?.error?.trim()) add("Original report", report.description);
  const detail = report.wildfire || report.power || report.evacuation || report.weatherAlert || report.earthquake || report.roadIncident || report.burnStatus || report.mesh
    || report.chainControl || report.roadSegment || report.sourceHealth;
  const labels: Record<string, string> = { acres: "Area (acres)", containment: "Containment (%)", depthKm: "Depth (km)", customersAffected: "Customers affected", estimatedRestoration: "Estimated restoration", plannedStart: "Planned start", plannedEnd: "Planned end", areaDesc: "Affected area", permission: "Burn permission", calfireObservedAt: "CAL FIRE report time" };
  const walk = (object: Record<string, unknown>, prefix = "") => {
    for (const [key, value] of Object.entries(object)) {
      if (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)) continue;
      const label = labels[key] || humanize(key);
      if (Array.isArray(value)) {
        if (value.every(v => typeof v !== "object")) add(prefix + label, value.join(", "));
      } else if (typeof value === "object") walk(value as Record<string, unknown>, prefix + (key === "closure" ? "" : label + " · "));
      else add(prefix + label, key === "containment" && value === 0 ? "0 / not reported" : value);
    }
  };
  if (detail) walk(detail as Record<string, unknown>);
  return values;
}
export function reportChanges(before: Report, after: Report) {
  const a = reportFields(before), b = reportFields(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter(key => a[key] !== b[key])
    .map(label => ({ label, kind: !Object.hasOwn(a, label) ? "added" : !Object.hasOwn(b, label) ? "removed" : "changed", before: a[label] || "Not supplied", after: b[label] || "Not supplied" }));
}

/**
 * A source field that is a list of identifiers (a mesh node's gateways), as
 * its entries, so it renders as short pills and never as a comma-separated
 * run of 64-character hashes. A lone hash is a list of one. A list counts
 * when any entry is a hash: gateway lists mix key hashes with reporter names
 * ("relay"), and requiring every entry to be a hash sent exactly those lists
 * to the page as raw text. A run of digits alone is a count (a node's
 * airtime in milliseconds, "18772000"), not a hash.
 */
export function identifierList(value: string): string[] | undefined {
  const parts = value.split(/\s*,\s*/).filter(Boolean);
  const hash = (part: string) => /^[0-9a-f]{8,}$/i.test(part) && /[a-f]/i.test(part);
  return parts.length && parts.some(hash) ? parts : undefined;
}

/**
 * Both sides of one change, for the list of what changed. When either side is
 * a list of identifiers the field is a list, so the other side is one too: a
 * gateway list that goes from key hashes to the relay's name alone ("relay"),
 * or back, used to be a list on one side and text on the other, which printed
 * the list whole, every 64-character key of it. A side the report did not
 * have ("Not supplied") is the empty list.
 */
export function changeValues(change: { kind: string; before: string; after: string }): { before: string | string[]; after: string | string[] } {
  const before = identifierList(change.before), after = identifierList(change.after);
  if (!before && !after) return { before: change.before, after: change.after };
  const entries = (value: string) => value.split(/\s*,\s*/).filter(Boolean);
  return {
    before: before ?? (change.kind === "added" ? [] : entries(change.before)),
    after: after ?? (change.kind === "removed" ? [] : entries(change.after)),
  };
}
