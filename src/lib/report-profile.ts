/**
 * Per-type reading of a report: the few numbers worth calling out, the details
 * grouped by what they describe, and a timeline of key moments and important
 * changes. Pure data (no markup) so each type can be tested; the detail view
 * renders it with design-system components.
 */
import type { Report, Revision } from "./event-model.ts";
import { humanize, isReading } from "./event-model.ts";
import { regionTimeZone } from "./time.ts";
import { ROAD_CHAINS_ON_RECORD_FROM, roadChainLevel } from "./road-corridor.ts";
import { OTHER_OVERDUE, REPEATER_EVERY, REPEATER_OVERDUE, onRelaySchedule } from "./mesh-monitors.ts";

export type ProfileStat = { label: string; value: string; sub?: string; progress?: { value: number; text: string } };
/** `list`: several entries, one a line. `shown`: how many of a long list to show before the rest fold. */
export type ProfileItem = { label: string; value?: string; identifiers?: string[]; list?: string[]; shown?: number };
export type ProfileSection = { title: string; items: ProfileItem[] };
/** `source`: an event in the world (report, log line, planned time). `system`: Grid's own record-keeping. */
export type MomentKind = "source" | "system";
export type ProfileMoment = { time: string; datetime: string; label: string; detail?: string; state: "past" | "now" | "future"; kind: MomentKind };
export type SourceLine = { at: number; n: number; text: string };
export type Profile = {
  /** "SR-108 E · Sullivan Creek → Hess Avenue Under-Crossing" style line, when the type knows better than areaLabel. */
  subtitle?: string;
  stats: ProfileStat[];
  sections: ProfileSection[];
  /** Short identifier strings for the header meta line ("CHP log 261109MR0185"). */
  identifiers: string[];
  /** Codes only a lookup needs, for the foot of the record ("NWS zones CAZ133, CAZ136"). */
  codes?: string;
  /** CHP's numbered log lines (from data), oldest first. */
  log?: SourceLine[];
  /** Label for the map pin: where exactly. */
  place?: string;
  /** Replaces "Reported <time>" in the header when the type has a better clock (mesh: last relayed). */
  when?: string;
  /** The source's own words when the envelope has none (burn: the line's message and call transcript). */
  original?: { text: string; full?: string };
  /** Said in place of the original report when its text is already on the page (a feed's error is its reason given). */
  originalNote?: string;
  timeline: ProfileMoment[];
  /** Day the timeline is on, when every moment shares it ("Nov 9"). */
  timelineDay?: string;
};

const DAY = 86_400_000;
const zoned = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hourCycle: "h23", ...options });
const clock = zoned({ hour: "2-digit", minute: "2-digit" });
const dayLabel = zoned({ month: "short", day: "numeric" });
const dayKey = zoned({ year: "numeric", month: "2-digit", day: "2-digit" });
const ms = (value: unknown) => (typeof value === "string" && value ? Date.parse(value) : NaN);
const has = (value: unknown) => value !== null && value !== undefined && value !== "";
/** Enum-like values humanized; free text gets a capital first letter. */
const text = (value: unknown) => (typeof value === "string" && /^[A-Z][A-Z0-9_]+$/.test(value) ? humanize(value) : String(value).replace(/^./, (c) => c.toUpperCase()));
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function duration(msValue: number) {
  // Under a minute, seconds: airtime of 8.8 s must not read as "0 m".
  if (Math.abs(msValue) < 60_000) return `${Math.round(Math.abs(msValue) / 1000)} s`;
  const minutes = Math.round(Math.abs(msValue) / 60_000);
  if (minutes < 60) return `${minutes} m`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours < 48) return rest ? `${hours} h ${String(rest).padStart(2, "0")} m` : `${hours} h`;
  return plural(Math.round(minutes / 1440), "day");
}
/** "Hwy 108 from A to B, near Jamestown" → "near Jamestown" (the rest repeats the route line). */
export const nearPlace = (areaLabel?: string | null) => /\bnear ([^,]+)$/i.exec(areaLabel || "")?.[0];
const ago = (t: number, now: number) => (now - t < 60_000 ? "just now" : `${duration(now - t)} ago`);

/** Key times plus "now", sorted; times on another day than the rest carry their date. */
type Entry = { at: number; label: string; detail?: string; kind?: MomentKind };
function moments(entries: Entry[], now: number): Pick<Profile, "timeline" | "timelineDay"> {
  const seen = new Set<string>();
  const items = entries
    .filter((e) => Number.isFinite(e.at))
    .filter((e) => !seen.has(e.label + e.at) && seen.add(e.label + e.at))
    .concat([{ at: now, label: "Now" }])
    // Same instant: the world's event before Grid's record of it.
    .sort((a, b) => a.at - b.at || Number(a.kind === "system") - Number(b.kind === "system"));
  const days = new Set(items.map((e) => dayKey.format(e.at)));
  const single = days.size === 1;
  return {
    timelineDay: single ? dayLabel.format(items[0].at) : undefined,
    timeline: items.map((e) => ({
      time: single ? clock.format(e.at) : `${dayLabel.format(e.at)}, ${clock.format(e.at)}`,
      datetime: new Date(e.at).toISOString(),
      label: e.label,
      detail: e.detail,
      state: e.label === "Now" ? "now" : e.at > now ? "future" : "past",
      kind: e.kind ?? "source",
    })),
  };
}

/** Status/severity and type-specific changes between saved versions, as timeline entries. */
function changes(revisions: Revision[], fields: (report: Report) => Record<string, string | undefined>) {
  const ordered = [...revisions].sort((a, b) => Number(a.revision) - Number(b.revision));
  const out: Entry[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const before = { Status: humanize(ordered[i - 1].event.status), Severity: humanize(ordered[i - 1].event.severity), ...fields(ordered[i - 1].event) };
    const after = { Status: humanize(ordered[i].event.status), Severity: humanize(ordered[i].event.severity), ...fields(ordered[i].event) };
    for (const [key, value] of Object.entries(after)) {
      const previous = before[key as keyof typeof before];
      if (value && previous && value !== previous)
        // Timed by when Grid saw the new version, so it is Grid's clock, not the source's.
        out.push({ at: ms(ordered[i].ingestedAt || ordered[i].observedAt), label: `${key}: ${value}`, detail: `was ${previous} · seen by Grid`, kind: "system" });
    }
  }
  return out;
}

/**
 * When Grid first saved the report: its revision 1. Not known (NaN) while that
 * revision is not among the loaded ones, because the oldest loaded revision of
 * a truncated history is not the first save.
 */
export const firstSaved = (revisions: Revision[], report: Report) => {
  const first = [...revisions].sort((a, b) => Number(a.revision) - Number(b.revision))[0];
  if (first) return Number(first.revision) === 1 ? ms(first.ingestedAt || first.observedAt) : NaN;
  return Number(report.revision) === 1 ? ms(report.ingestedAt) : NaN;
};

/**
 * Since when a standing state has held its current value, as far as the
 * loaded revisions can say. `changed`: the revision where it took the value
 * is loaded, so the time is known (on Grid's clock). Otherwise the value has
 * held through everything loaded, which is a lower bound: `recorded` when
 * that reaches revision 1 (where recording began), `loaded` when history is
 * truncated, still loading or failed.
 */
type Held = { at: number; kind: "changed" | "recorded" | "loaded" };
function heldSince<T>(revisions: Revision[], value: (report: Report) => T, current: T, complete: boolean): Held | undefined {
  const ordered = [...revisions].sort((a, b) => Number(b.revision) - Number(a.revision));
  if (!ordered.length || value(ordered[0].event) !== current) return undefined;
  let i = 0;
  while (i + 1 < ordered.length && value(ordered[i + 1].event) === current) i++;
  const at = ms(ordered[i].ingestedAt || ordered[i].observedAt);
  if (!Number.isFinite(at)) return undefined;
  return { at, kind: i + 1 < ordered.length ? "changed" : complete && Number(ordered[i].revision) === 1 ? "recorded" : "loaded" };
}
const heldNote = (held: Held) => (held.kind === "changed" ? `since ${dayLabel.format(held.at)}` : held.kind === "recorded" ? `on record since ${dayLabel.format(held.at)}` : "earlier history not loaded");
/** A timeline's own admission that it starts part-way: the oldest loaded revision is not the beginning. */
const notLoaded = (revisions: Revision[], complete: boolean): Entry[] => {
  if (complete || !revisions.length) return [];
  const oldest = [...revisions].sort((a, b) => Number(a.revision) - Number(b.revision))[0];
  return Number(oldest.revision) === 1 ? [] : [{ at: ms(oldest.ingestedAt || oldest.observedAt), label: "Earlier history not loaded", kind: "system" }];
};

/**
 * When the source says it happened. Version timestamps are Grid's clock, so a
 * candidate later than Grid's first save is not a report time and is dropped.
 */
const reportedAt = (report: Report, revisions: Revision[], explicit?: number) => {
  const saved = firstSaved(revisions, report);
  const candidates = [explicit, ms(report.effective), ...revisions.map((r) => ms(r.event.observedAt)), ms(report.observedAt)]
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  const best = Number.isFinite(explicit ?? NaN) ? explicit! : Math.min(...candidates);
  return Number.isFinite(best) && (!Number.isFinite(saved) || best <= saved + 60_000) ? best : NaN;
};
const common = (report: Report, revisions: Revision[], explicit?: number): Entry[] => {
  const versions = revisions.length;
  return [
    { at: reportedAt(report, revisions, explicit), label: "Reported", detail: report.provenance.attribution || report.provenance.sourceName || undefined },
    { at: firstSaved(revisions, report), label: "First saved by Grid", kind: "system", detail: versions > 1 ? `${versions} revisions since` : undefined },
  ];
};

/**
 * CHP's numbered log, from sierra-data (`roadIncident.log`, oldest first). The
 * SDK types predate the field, so it is read defensively; older data has none.
 */
function incidentLog(report: Report): SourceLine[] {
  const raw = (report.roadIncident as { log?: { number?: number; at?: string; text?: string }[] } | undefined)?.log ?? [];
  return raw
    .map((e) => ({ at: ms(e.at), n: Number(e.number) || 0, text: String(e.text ?? "").trim() }))
    .filter((e) => Number.isFinite(e.at) && e.text)
    .sort((a, b) => a.n - b.n);
}

/** Regional calendar day as a UTC midnight, so day differences ignore DST. */
const regionalDay = (t: number) => { const [m, d, y] = dayKey.format(t).split("/").map(Number); return Date.UTC(y, m - 1, d); };
const windowDay = (t: number, now: number) => {
  const days = Math.round((regionalDay(t) - regionalDay(now)) / DAY);
  return days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : dayLabel.format(t);
};

function roadClosure(report: Report, revisions: Revision[], now: number): Profile {
  const c = report.roadIncident!.closure!;
  const start = ms(c.plannedStart), end = ms(c.plannedEnd), setUp = ms(c.setUpAt);
  const lanes = String(c.lanesClosed || "").trim(), total = Number(c.totalLanes) || 0;
  const laneText = /^\d+$/.test(lanes) && total ? `Lane ${lanes} of ${total}` : lanes ? humanize(lanes) : "Not reported";
  const stats: ProfileStat[] = [
    { label: "Lanes", value: laneText, sub: [c.closureType && humanize(c.closureType).toLowerCase(), "closed"].filter(Boolean).reverse().join(" · ") },
    { label: "Est. delay", value: has(c.estimatedDelayMinutes) ? `${c.estimatedDelayMinutes} min` : "Not reported", sub: "Caltrans estimate" },
  ];
  if (Number.isFinite(start) && Number.isFinite(end)) {
    stats.push({ label: "Window", value: `${clock.format(start)} – ${clock.format(end)}`, sub: `${duration(end - start)} · ${now > end ? "ended" : "ends"} ${windowDay(end, now)}` });
    if (now >= start && now <= end) stats.push({ label: "Progress", value: `${Math.round(((now - start) / (end - start)) * 100)}%`, progress: { value: (now - start) / (end - start), text: `${duration(now - start)} elapsed · ${duration(end - now)} remaining` } });
    else stats.push({ label: now < start ? "Starts" : "Ended", value: now < start ? `in ${duration(start - now)}` : `${duration(now - end)} ago`, sub: now < start ? `${dayLabel.format(start)}, ${clock.format(start)} PT` : undefined });
  }
  const route = [c.route, c.direction && c.direction[0]].filter(Boolean).join(" ");
  const extent = c.beginLocation && c.endLocation && c.beginLocation !== c.endLocation ? `${c.beginLocation} → ${c.endLocation}` : c.beginLocation || c.endLocation || "";
  return {
    subtitle: [route, extent].filter(Boolean).join(" · ") || undefined,
    place: extent || undefined,
    stats,
    sections: [
      { title: "Where", items: [
        { label: "Route", value: [c.route, c.facility].filter(Boolean).join(" · ") },
        { label: "Direction", value: c.direction ? (/^(north|south|east|west)$/i.test(c.direction) ? `${c.direction}bound` : c.direction) : undefined },
        { label: "Extent", value: extent || undefined },
        { label: "District", value: has(c.district) ? `Caltrans D${c.district}` : undefined },
        { label: "Nearest place", value: nearPlace(report.areaLabel)?.replace(/^near /i, "") },
      ] },
      { title: "Work", items: [
        { label: "Work type", value: c.workType || undefined },
        { label: "Closure type", value: c.closureType || undefined },
        { label: "Duration class", value: [c.closureDuration, c.endIndefinite ? "indefinite" : "not indefinite"].filter(Boolean).join(" · ") },
        { label: "Lanes", value: lanes ? `${/^\d+$/.test(lanes) ? `Lane ${lanes}` : humanize(lanes)} closed${total ? ` · ${plural(total, "lane")} total` : ""}` : undefined },
      ] },
      // The window id restates the closure id and start; the closure id alone identifies it in the header.
      { title: "Identifiers", items: [{ label: "Closure", value: c.closureId || undefined }] },
    ],
    identifiers: [],
    ...moments([
      { at: start, label: "Planned start" },
      { at: setUp, label: "Set up on the road" },
      ...common(report, revisions),
      ...changes(revisions, (r) => ({ Lanes: r.roadIncident?.closure?.lanesClosed || undefined, "Planned end": r.roadIncident?.closure?.plannedEnd ? clock.format(ms(r.roadIncident.closure.plannedEnd)) : undefined })),
      { at: end, label: "Planned end" },
    ], now),
  };
}

function roadIncident(report: Report, revisions: Revision[], now: number): Profile {
  const r = report.roadIncident!, m = (r.metadata ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map((k) => m[k]).find(has) as string | undefined;
  const log = incidentLog(report);
  const used = new Set(["incident_type", "lanes_blocked", "injuries", "roadway_status", "last_update_time", "log_number", "coordinates", "reported_times", "report_time", "location_cross_streets"]);
  // With the log parsed, fields that retell it ("fire report", "reported smoke", notes) are narrative, not details.
  const narrative = (key: string) => log.length > 0 && /report|notes|smoke|narrative|description|summary/i.test(key);
  const updated = ms(pick("last_update_time")) || (log.length ? log[log.length - 1].at : NaN);
  const lanes = pick("lanes_blocked", "roadway_status");
  const injuries = pick("injuries");
  return {
    place: pick("location_cross_streets") ? text(pick("location_cross_streets")) : undefined,
    stats: [
      { label: "Incident", value: pick("incident_type") ? text(pick("incident_type")) : humanize(report.category || "incident") },
      // One tile for road impact: lanes when given, else the impact class ("None to roads").
      { label: "Road impact", value: lanes ? text(lanes) : r.impact ? (/^none$/i.test(r.impact) ? "None" : text(r.impact)) : "Not reported", sub: !lanes && r.impact ? "to roads" : undefined },
      { label: "Injuries", value: injuries ? text(injuries) : "Not reported" },
      { label: "Last log entry", value: Number.isFinite(updated) ? ago(updated, now) : "Not reported", sub: Number.isFinite(updated) ? `${clock.format(updated)} PT` : undefined },
    ],
    sections: [
      { title: "Incident", items: Object.entries(m).filter(([k, v]) => !used.has(k) && !narrative(k) && has(v) && typeof v !== "object").map(([k, v]) => ({ label: humanize(k), value: text(v) })) },
      { title: "Identifiers", items: [{ label: "CHP log", value: r.logNumber || pick("log_number") }] },
    ],
    identifiers: [],
    log,
    ...moments([
      // The report time is `effective` (CHP's dispatch time), which reportedAt prefers.
      ...common(report, revisions),
      ...log.map((l): Entry => ({ at: l.at, label: l.text, detail: `CHP log [${l.n}]` })),
      ...changes(revisions, (e) => ({ Lanes: (e.roadIncident?.metadata as Record<string, string> | undefined)?.lanes_blocked })),
    ], now),
  };
}

function wildfire(report: Report, revisions: Revision[], now: number): Profile {
  const w = report.wildfire!;
  const acres = (a: number) => `${a.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 1 : 0 })} ac`;
  const updated = ms(report.observedAt) || ms(report.ingestedAt);
  return {
    stats: [
      { label: "Size", value: has(w.acres) ? acres(Number(w.acres)) : "Not reported", sub: w.hasPerimeter ? "Mapped perimeter" : "No perimeter yet" },
      { label: "Containment", value: has(w.containment) && Number(w.containment) > 0 ? `${w.containment}%` : "Not reported", progress: has(w.containment) && Number(w.containment) > 0 ? { value: Number(w.containment) / 100, text: "contained" } : undefined },
      { label: "Last update", value: Number.isFinite(updated) ? ago(updated, now) : "Not reported", sub: Number.isFinite(updated) ? `${dayLabel.format(updated)}, ${clock.format(updated)} PT` : undefined },
    ],
    sections: [{ title: "Fire", items: [
      { label: "County", value: w.county || undefined },
      { label: "Cause", value: w.cause ? text(w.cause) : undefined },
      { label: "Started", value: report.effective ? `${dayLabel.format(ms(report.effective))}, ${clock.format(ms(report.effective))} PT` : undefined },
    ] }],
    identifiers: [],
    ...moments([
      { at: ms(report.effective), label: "Started" },
      ...common(report, revisions),
      ...changes(revisions, (e) => ({ Size: has(e.wildfire?.acres) ? acres(Number(e.wildfire!.acres)) : undefined, Containment: has(e.wildfire?.containment) ? `${e.wildfire!.containment}%` : undefined })),
    ], now),
  };
}

function power(report: Report, revisions: Revision[], now: number): Profile {
  const p = report.power!;
  const restore = ms(p.estimatedRestoration);
  const psps = !!(p.eventName || p.stage);
  return {
    stats: [
      { label: "Customers", value: has(p.customersAffected) ? Number(p.customersAffected).toLocaleString("en-US") : "Not reported", sub: "without power" },
      { label: "Medical baseline", value: has(p.medicalBaselineAffected) ? Number(p.medicalBaselineAffected).toLocaleString("en-US") : "Not reported", sub: "customers affected" },
      { label: "Est. restoration", value: Number.isFinite(restore) ? `${clock.format(restore)} PT` : "Not given", sub: Number.isFinite(restore) ? (restore > now ? `in ${duration(restore - now)} · ${windowDay(restore, now)}` : `${duration(now - restore)} ago`) : undefined },
      { label: psps ? "Shutoff stage" : "Crew", value: psps ? text(p.stage || "Not reported") : p.crewStatus || "Not reported" },
    ],
    sections: [
      { title: psps ? "Public safety power shutoff" : "Outage", items: [
        { label: "Cause", value: p.cause ? text(p.cause) : undefined },
        { label: "Crew status", value: psps ? p.crewStatus || undefined : undefined },
        { label: "Event", value: p.eventName || undefined },
        { label: "Time period", value: p.timePeriod || undefined },
      ] },
      { title: "Identifiers", items: [{ label: "Outage", value: p.outageId || undefined }, { label: "Event ID", value: p.eventId || undefined }] },
    ],
    identifiers: [],
    ...moments([
      { at: ms(p.deEnergizationStart), label: "De-energization starts" },
      { at: ms(p.deEnergizationEnd), label: "De-energization ends" },
      ...common(report, revisions),
      ...changes(revisions, (e) => ({ Crew: e.power?.crewStatus || undefined, Customers: has(e.power?.customersAffected) ? Number(e.power!.customersAffected).toLocaleString("en-US") : undefined })),
      { at: restore, label: "Estimated restoration" },
      { at: ms(p.allClear), label: "All clear" },
    ], now),
  };
}

function evacuation(report: Report, revisions: Revision[], now: number): Profile {
  const e = report.evacuation!;
  return {
    stats: [
      { label: "Level", value: e.level ? text(e.level) : "Not reported", sub: e.level === "ORDER" ? "Leave now" : e.level === "WARNING" ? "Prepare to leave" : undefined },
      { label: "Zone", value: e.zoneId || "Not reported" },
      { label: "County", value: e.county ? text(e.county) : "Not reported" },
    ],
    sections: [{ title: "Zone", items: [{ label: "Event type", value: e.eventType ? text(e.eventType) : undefined }, { label: "Area", value: report.areaLabel || undefined }] }],
    identifiers: [],
    ...moments([{ at: ms(report.effective), label: "In effect" }, ...common(report, revisions), ...changes(revisions, (r) => ({ Level: r.evacuation?.level ? text(r.evacuation.level) : undefined })), { at: ms(report.expires), label: "Expires" }], now),
  };
}

/** A bulletin's text without its hard line breaks; its own paragraphs and "- " bullets stay apart. A dash that wraps mid-sentence is a range ("5000\n- 7000 feet"), not a bullet. */
function unwrapped(source?: string | null): Pick<ProfileItem, "value" | "list"> {
  const text = String(source ?? "").trim();
  const breaks = text.startsWith("- ") ? /\n\s*\n|\n\s*(?=- )/ : /\n\s*\n|(?<=[.!?:]\s*)\n\s*(?=- )/;
  const blocks = text.split(breaks).map((block) => block.replace(/\s+/g, " ").replace(/^- (?!\d)/, "").trim()).filter(Boolean);
  return blocks.length > 1 ? { list: blocks } : { value: blocks[0] };
}

/**
 * An alert's labelled parts ("* WHAT...Heavy snow expected") in the weather
 * service's own words. Any label counts, so that a part with an unusual one is
 * not read as the end of the part before it. Empty when the text has none, as
 * when an alert is allowed to expire.
 */
export function alertParts(description?: string | null): ProfileItem[] {
  const pieces = String(description ?? "").split(/(?:^|\s)\*\s*([A-Za-z0-9][^*.]{0,45}?)\s*\.{2,}/);
  const parts: ProfileItem[] = [];
  for (let i = 1; i + 1 < pieces.length; i += 2) {
    const label = pieces[i].replace(/\s+/g, " "), content = unwrapped(pieces[i + 1]);
    if (content.value || content.list) parts.push({ label: (label[0].toUpperCase() + label.slice(1).toLowerCase()).replace(/\brh\b/i, "RH"), ...content });
  }
  return parts;
}

function weatherAlert(report: Report, revisions: Revision[], now: number): Profile {
  const w = report.weatherAlert!;
  const ends = ms(report.expires);
  return {
    stats: [
      { label: "NWS severity", value: w.nwsSeverity || "Not reported" },
      { label: "Certainty", value: w.certainty || "Not reported" },
      { label: "Urgency", value: w.urgency || "Not reported" },
      { label: "Ends", value: Number.isFinite(ends) ? `${clock.format(ends)} PT` : "Not given", sub: Number.isFinite(ends) ? (ends > now ? `in ${duration(ends - now)} · ${windowDay(ends, now)}` : "ended") : undefined },
    ],
    sections: [
      { title: "Forecast", items: alertParts(report.description) },
      { title: "Notice", items: [
        { label: "Instruction", ...unwrapped(w.instruction) },
        { label: "Areas", shown: 5, list: (w.areaDesc ?? "").split(";").map((area) => area.trim()).filter(Boolean) },
      ] },
    ],
    codes: w.zones?.length ? `NWS zones ${w.zones.join(", ")}` : undefined,
    identifiers: [],
    ...moments([{ at: ms(report.effective), label: "In effect" }, ...common(report, revisions), ...changes(revisions, () => ({})), { at: ends, label: "Ends" }], now),
  };
}


// The same schedule and thresholds the Mesh page's relay panel uses, so a node's report and the panel agree.
const READ_EVERY = REPEATER_EVERY;
type MeshAdmin = Partial<Record<"reporterId" | "reportedAt" | "lastSuccessAt" | "lastAttemptAt" | "batteryPercentSource", string>> &
  Partial<Record<"batteryVolts" | "batteryPercent" | "temperatureC" | "humidity" | "pressure" | "noiseFloorDbm" | "lastSnrDb" | "lastRssiDbm" | "txQueueLen", number | null>> &
  Partial<Record<"uptimeSeconds" | "airtimeMs" | "rxAirtimeMs" | "packetsSent" | "packetsReceived" | "sentFlood" | "sentDirect" | "recvFlood" | "recvDirect" | "directDups" | "floodDups" | "fullEvents" | "recvErrors", string | number>>;
type MeshTelemetry = { snr?: number; rssi?: number; hopCount?: number; gateways?: string[]; lastAdvertAt?: string; lastHeardAt?: string; lastRelayedAt?: string; admin?: MeshAdmin | null };
const count = (v: unknown) => (has(v) && Number.isFinite(Number(v)) ? Number(v).toLocaleString("en-US") : undefined);
const num = (v: unknown, unit: string, digits = 1) => (has(v) && Number.isFinite(Number(v)) ? `${Number(v).toLocaleString("en-US", { maximumFractionDigits: digits })} ${unit}` : undefined);
const at = (t: number, now: number) => (Number.isFinite(t) ? `${ago(t, now)} · ${dayLabel.format(t)}, ${clock.format(t)} PT` : undefined);

/**
 * A mesh node. Two clocks matter and neither is `observedAt` (which moves only
 * with a revision): when the mesh last heard or relayed through it, and when an
 * operator's monitor last reached it. Admin readings are as of that last reach,
 * which can be weeks old while the node relays happily, so they say so.
 */
function meshNode(report: Report, revisions: Revision[], now: number): Profile {
  const m = report.mesh!;
  const t = (m.telemetry ?? {}) as MeshTelemetry;
  const a = (t.admin ?? {}) as MeshAdmin;
  const heard = ms(t.lastHeardAt), relayed = ms(t.lastRelayedAt), advert = ms(t.lastAdvertAt);
  const reached = ms(a.lastSuccessAt), tried = ms(a.lastAttemptAt);
  const latest = Math.max(...[heard, relayed].filter(Number.isFinite), -Infinity);
  const asOf = Number.isFinite(reached) ? `as of ${dayLabel.format(reached)}${now - reached > DAY ? ` (${ago(reached, now)})` : ""}` : undefined;
  // Reachability is a monitor's verdict. Without monitor readings (no monitor, or
  // one that has never reached the node) it says nothing about the node, so it
  // is not shown: "Unreachable" there would read as the node being down.
  const monitored = !!t.admin;
  // A repeater is read on a schedule, not continuously: about every 30 minutes
  // (the relay's `RepeaterInterval`). A read 26 minutes old is on time, so a
  // problem is only a read that failed, or none for well past one interval.
  const scheduled = /repeater/i.test(m.nodeType ?? "") && onRelaySchedule(a.reporterId);
  const failed = Number.isFinite(tried) && (!Number.isFinite(reached) || tried > reached + 60_000);
  const overdue = /repeater/i.test(m.nodeType ?? "") && Number.isFinite(reached) && now - reached > (scheduled ? REPEATER_OVERDUE : OTHER_OVERDUE);
  const due = scheduled && Number.isFinite(tried) ? tried + READ_EVERY : NaN;
  const monitorLine = !monitored ? undefined
    : failed ? `Last read failed ${ago(tried, now)}${Number.isFinite(reached) ? ` · last good read ${ago(reached, now)}` : " · never read"}`
    : overdue ? `No read for ${duration(now - reached)}${scheduled ? " · expected about every 30 min" : ""}`
    : Number.isFinite(reached) ? `Read ${ago(reached, now)}${Number.isFinite(due) ? ` · next due ${due > now ? `about ${clock.format(due)} PT` : "now"}` : ""}` : undefined;
  const reach = monitored && m.reachability && !/UNSPECIFIED/.test(m.reachability) ? text(m.reachability) : undefined;
  const gateways = Array.isArray(t.gateways) ? t.gateways : [];
  const ms2 = (v: unknown) => (has(v) && Number.isFinite(Number(v)) ? duration(Number(v)) : undefined);
  return {
    when: Number.isFinite(latest) ? `Last ${latest === relayed ? "relayed" : "heard"} ${ago(latest, now)}` : undefined,
    place: m.name || undefined,
    stats: [
      { label: "Last relayed", value: Number.isFinite(relayed) ? ago(relayed, now) : "Not reported", sub: Number.isFinite(heard) ? `Advert heard ${ago(heard, now)}` : undefined },
      ...(monitored ? [{ label: "Monitor", value: failed || overdue ? (reach === "Unreachable" ? "Unreachable" : "Read overdue") : reach ?? "Not reported", sub: monitorLine }] : []),
      { label: "Battery", value: num(a.batteryVolts, "V", 2) ?? "Not reported", sub: [has(a.batteryPercent) ? `${Math.round(Number(a.batteryPercent))}%${a.batteryPercentSource ? ` ${a.batteryPercentSource}` : ""}` : "", asOf].filter(Boolean).join(" · ") || undefined },
      { label: "Signal", value: num(t.snr, "dB SNR") ?? "Not reported", sub: [num(t.rssi, "dBm", 0), gateways.length ? plural(gateways.length, "gateway") : ""].filter(Boolean).join(" · ") || undefined },
    ],
    sections: [
      { title: "Node", items: [
        { label: "Type", value: m.nodeType ? text(m.nodeType) : undefined },
        { label: "Public key", identifiers: m.publicKey ? [m.publicKey] : undefined },
      ] },
      { title: "Mesh activity", items: [
        { label: "Last relayed", value: at(relayed, now) },
        { label: "Advert last heard", value: at(heard, now) },
        // The advert's own stamp is the node's clock; say so when it is ahead of ours.
        { label: "Advert time (node clock)", value: Number.isFinite(advert) ? `${dayLabel.format(advert)}, ${clock.format(advert)} PT${advert > now + 5 * 60_000 ? " · ahead of real time" : ""}` : undefined },
        { label: "Path", value: [has(t.hopCount) ? plural(Number(t.hopCount), "hop") : "", num(t.snr, "dB SNR"), num(t.rssi, "dBm RSSI", 0)].filter(Boolean).join(" · ") },
      ] },
      { title: a.reporterId ? `Monitor · ${a.reporterId}` : "Monitor", items: !monitored ? [] : [
        { label: "Reachability", value: reach },
        { label: "Last read", value: at(reached, now) },
        // Shown only when it differs: on a good read the try and the read are the same moment.
        { label: "Last try (failed)", value: failed ? at(tried, now) : undefined },
        { label: "Next read due", value: Number.isFinite(due) ? (due > now ? `about ${clock.format(due)} PT · read about every 30 min` : "now · read about every 30 min") : undefined },
        { label: "How to read this", value: scheduled ? "The monitor reads this repeater about every 30 minutes. The health and traffic figures below are from the last good read, not live." : undefined },
      ] },
      { title: asOf ? `Health · ${asOf}` : "Health", items: [
        { label: "Battery", value: [num(a.batteryVolts, "V", 2), has(a.batteryPercent) ? `${Math.round(Number(a.batteryPercent))}%${a.batteryPercentSource ? ` (${a.batteryPercentSource})` : ""}` : ""].filter(Boolean).join(" · ") },
        { label: "Temperature", value: num(a.temperatureC, "°C") },
        { label: "Humidity", value: num(a.humidity, "%") },
        { label: "Pressure", value: num(a.pressure, "hPa") },
        { label: "Uptime", value: has(a.uptimeSeconds) ? duration(Number(a.uptimeSeconds) * 1000) : undefined },
        { label: "Noise floor", value: num(a.noiseFloorDbm, "dBm", 0) },
        { label: "Last packet", value: [num(a.lastSnrDb, "dB SNR", 2), num(a.lastRssiDbm, "dBm RSSI", 0)].filter(Boolean).join(" · ") },
        { label: "Transmit queue", value: count(a.txQueueLen) },
        { label: "Airtime", value: [ms2(a.airtimeMs) && `${ms2(a.airtimeMs)} transmit`, ms2(a.rxAirtimeMs) && `${ms2(a.rxAirtimeMs)} receive`].filter(Boolean).join(" · ") },
      ] },
      { title: "Traffic since boot", items: [
        { label: "Packets received", value: count(a.packetsReceived) },
        { label: "Packets sent", value: count(a.packetsSent) },
        { label: "Flood received / sent", value: has(a.recvFlood) || has(a.sentFlood) ? `${count(a.recvFlood) ?? "—"} / ${count(a.sentFlood) ?? "—"}` : undefined },
        { label: "Direct received / sent", value: has(a.recvDirect) || has(a.sentDirect) ? `${count(a.recvDirect) ?? "—"} / ${count(a.sentDirect) ?? "—"}` : undefined },
        { label: "Duplicates flood / direct", value: has(a.floodDups) || has(a.directDups) ? `${count(a.floodDups) ?? "—"} / ${count(a.directDups) ?? "—"}` : undefined },
        { label: "Receive errors", value: count(a.recvErrors) },
        { label: "Queue-full events", value: count(a.fullEvents) },
      ] },
      { title: gateways.length ? `Heard by ${plural(gateways.length, "gateway")}` : "Gateways", items: [{ label: "Gateways", identifiers: gateways }] },
    ],
    identifiers: [],
    // Activity, not "reported": a node has no report time, and observedAt only moves with a revision.
    ...moments([
      { at: reached, label: "Monitor read it", detail: a.reporterId || undefined },
      { at: heard, label: "Advert heard" },
      // A try is its own moment only when it failed; a good read is already above.
      ...(failed ? [{ at: tried, label: "Monitor tried", detail: "no answer" }] : []),
      { at: relayed, label: "Last relayed" },
      { at: firstSaved(revisions, report), label: "First saved by Grid", kind: "system" as const },
    ].filter((e) => !Number.isFinite(e.at) || e.at <= now), now),
  };
}

type BurnObservation = { message?: string; transcript?: string; confidence?: number; observedAt?: string };
type BurnLine = { id?: string; name?: string; phone?: string; burnDay?: string; observation?: BurnObservation | null };
type BurnStatus = { burnDay?: string; calfireStatus?: string; permission?: string; calfireEffective?: string; calfireArea?: string; calfireObservedAt?: string; burnLines?: BurnLine[] };
/** Changes older than this are counted, not listed: a burn event never ends and can change daily. */
export const BURN_WINDOW_DAYS = 30;
const burnDayText = (v?: string) => ({ BURN_DAY_YES: "Burn day", BURN_DAY_NO: "No-burn day", BURN_DAY_MARGINAL: "Burn day above 3,500 ft" } as Record<string, string>)[v ?? ""] ?? "Unknown";
const permissionText = (v?: string) => ({ BURN_PERMISSION_ALLOWED: "Allowed", BURN_PERMISSION_PROHIBITED: "Not allowed" } as Record<string, string>)[v ?? ""] ?? "Unknown";
const calfireText = (v?: string) => (v ? humanize(v) : "Unknown");
export const phone = (v?: string) => (v && /^\+1\d{10}$/.test(v) ? `(${v.slice(2, 5)}) ${v.slice(5, 8)}-${v.slice(8)}` : v);

/**
 * County burn status: an ambient event that never ends and whose value is when
 * it changed. Callouts are today's answer and how long it has held; the
 * timeline lists only transitions (burn day, permission, CAL FIRE status)
 * within BURN_WINDOW_DAYS, and counts older ones.
 */
function burnStatus(report: Report, revisions: Revision[], now: number, complete: boolean): Profile {
  const b = report.burnStatus as BurnStatus;
  const lines = b.burnLines ?? [];
  const read = lines.map((l) => l.observation).filter((o): o is BurnObservation => !!o?.observedAt);
  const latestRead = read.map((o) => ms(o.observedAt)).filter(Number.isFinite).sort((x, y) => y - x)[0];
  const fields = (e: Report) => {
    const v = e.burnStatus as BurnStatus | undefined;
    return { "Burning": v ? permissionText(v.permission) : undefined, "Air district": v ? burnDayText(v.burnDay) : undefined, "CAL FIRE": v?.calfireStatus ? calfireText(v.calfireStatus) : undefined };
  };
  // A failed reading ("Unknown") is a gap, not a decision: only real flips go on the timeline.
  const transitions = changes(revisions, fields)
    .filter((e) => !/: Unknown$/.test(e.label) && !/^was Unknown/.test(e.detail ?? ""))
    .map((e) => ({ ...e, kind: "source" as const, detail: e.detail?.replace(" · seen by Grid", "") }));
  // Since when has "Burning: <now>" held? Known when the revision where it took this value is loaded;
  // otherwise only "at least" as long as the loaded revisions reach.
  const held = heldSince(revisions, (e) => (e.burnStatus as BurnStatus | undefined)?.permission, b.permission, complete);
  const cutoff = now - BURN_WINDOW_DAYS * DAY;
  const recent = transitions.filter((e) => e.at >= cutoff), older = transitions.length - recent.length;
  const first = lines.find((l) => l.observation?.message);
  return {
    when: Number.isFinite(latestRead) ? `Burn line read ${ago(latestRead, now)}` : undefined,
    original: first?.observation?.message ? { text: first.observation.message, full: first.observation.transcript || undefined } : undefined,
    stats: [
      { label: "Burning today", value: permissionText(b.permission), sub: b.permission === "BURN_PERMISSION_ALLOWED" ? "Air district and CAL FIRE both permit" : b.permission === "BURN_PERMISSION_PROHIBITED" ? "Either authority prohibits it" : "One authority could not be read" },
      { label: "Air district", value: burnDayText(b.burnDay), sub: Number.isFinite(latestRead) ? `Burn line read ${clock.format(latestRead)} PT` : "No reading today" },
      { label: "CAL FIRE", value: calfireText(b.calfireStatus), sub: [b.calfireStatus === "CALFIRE_BURNING_ALLOWED" ? "CAL FIRE is not restricting; the air district decides" : "", b.calfireArea, b.calfireEffective ? `since ${dayLabel.format(ms(b.calfireEffective))}` : ""].filter(Boolean).join(" · ") || undefined },
      { label: "Unchanged for", value: held ? `${held.kind === "changed" ? "" : "At least "}${duration(now - held.at)}` : "Not known", sub: held ? heldNote(held) : undefined },
    ],
    sections: [
      ...lines.map((l) => ({ title: l.name || "Burn line", items: [
        { label: "Today", value: burnDayText(l.burnDay) },
        { label: "Message", value: l.observation?.message },
        { label: "Read", value: l.observation?.observedAt ? at(ms(l.observation.observedAt), now) : "No reading" },
        { label: "Confidence", value: has(l.observation?.confidence) ? `${l.observation!.confidence}% (transcribed call)` : undefined },
        { label: "Phone", value: phone(l.phone) },
      ] })),
      { title: "CAL FIRE", items: [
        { label: "Status", value: calfireText(b.calfireStatus) },
        { label: "Area", value: b.calfireArea },
        { label: "Effective", value: b.calfireEffective ? `${dayLabel.format(ms(b.calfireEffective))}, ${clock.format(ms(b.calfireEffective))} PT` : undefined },
        { label: "Checked", value: b.calfireObservedAt ? at(ms(b.calfireObservedAt), now) : undefined },
      ] },
    ],
    identifiers: [],
    ...moments([
      ...recent,
      ...(older > 0 ? [{ at: cutoff, label: `${plural(older, "earlier change")} not shown`, kind: "system" as const }] : []),
      ...notLoaded(revisions, complete),
      // Calls that repeated the answer: each is on record, and none is a change.
      ...burnReadings(revisions).filter((e) => e.at >= cutoff && e.at !== latestRead),
      ...(Number.isFinite(latestRead) ? [{ at: latestRead, label: `Burn line: ${burnDayText(b.burnDay)}`, detail: "today's reading" }] : []),
    ], now),
  };
}

export type ReadingCall = { at: number; line: string; answer: string; message?: string };
/**
 * Which call a burn reading records: the line or lines whose call is newer
 * than in the revision before it (one revision can carry two lines' calls),
 * oldest first. Without that revision, the line called last. Empty when no
 * line's call moved (the reading was of something else).
 */
export function readingCalls(revision: Revision, previous?: Revision): ReadingCall[] {
  const called = (l: BurnLine) => ms(l.observation?.observedAt);
  const lines = ((revision.event.burnStatus as BurnStatus | undefined)?.burnLines ?? []).filter((l) => Number.isFinite(called(l)));
  const known = !!previous && Number(previous.revision) === Number(revision.revision) - 1;
  const before = new Map((((previous?.event.burnStatus as BurnStatus | undefined)?.burnLines) ?? []).map((l) => [l.id, called(l)]));
  const picked = known ? lines.filter((l) => !(called(l) <= (before.get(l.id) ?? -Infinity))) : [...lines].sort((x, y) => called(y) - called(x)).slice(0, 1);
  return picked.sort((x, y) => called(x) - called(y))
    .map((l) => ({ at: called(l), line: l.name || l.id || "Burn line", answer: burnDayText(l.burnDay), message: l.observation?.message || undefined }));
}

/**
 * The calls that confirmed a burn answer without changing it (READING
 * revisions), each at the time of the call.
 */
export function burnReadings(revisions: Revision[]): Entry[] {
  const byNumber = new Map(revisions.map((r) => [Number(r.revision), r]));
  return revisions.filter((r) => isReading(r)).flatMap((r) =>
    readingCalls(r, byNumber.get(Number(r.revision) - 1)).reverse().map((call) => ({ at: call.at, label: `Checked: ${call.answer}`, detail: call.message || call.line })));
}

type ChainPlace = { place?: string };
type ChainControl = { level?: string; highway?: string; direction?: string; from?: ChainPlace; to?: ChainPlace; inferred?: boolean; signs?: { id?: string; place?: string; direction?: string; level?: string; since?: string | null }[] };
const chainRequirement = (level?: string) => ({ R1: "Chains or snow tires", R2: "Chains, or 4WD with snow tires", R3: "Chains on every vehicle" } as Record<string, string>)[level ?? ""] ?? "Chain control";
const chainExtent = (c?: ChainControl) => (!c?.from?.place ? "" : !c.to?.place || c.to.place.toLowerCase() === c.from.place.toLowerCase() ? c.from.place : `${c.from.place} to ${c.to.place}`);

/**
 * A chain requirement on a stretch of highway. Its event is a slot (one per
 * highway and level): ACTIVE while Caltrans posts it, not ACTIVE once lifted,
 * and ACTIVE again in a new revision the next time. The timeline is read from
 * the revisions: each posting, each time the stretch changed while posted,
 * and each lifting.
 */
function chainControl(report: Report, revisions: Revision[], now: number, complete: boolean): Profile {
  const c = report.chainControl as ChainControl;
  const signs = c.signs ?? [];
  const level = c.level || "Chain control";
  const began = ms(report.effective), ended = report.status === "ACTIVE" ? NaN : ms(report.observedAt);
  const stamp = (t: number) => `${dayLabel.format(t)}, ${clock.format(t)}`;
  const ordered = [...revisions].sort((a, b) => Number(a.revision) - Number(b.revision));
  const entries: Entry[] = [];
  ordered.forEach((r, i) => {
    const e = r.event, v = e.chainControl as ChainControl | undefined, n = Number(r.revision);
    const before = i > 0 && Number(ordered[i - 1].revision) === n - 1 ? ordered[i - 1].event : undefined;
    const was = before?.chainControl as ChainControl | undefined;
    const seen = ms(r.ingestedAt || r.observedAt), name = v?.level || "Chain control";
    if (e.status !== "ACTIVE") {
      if (!before || before.status === "ACTIVE") entries.push({ at: seen, label: "Lifted", detail: "no longer listed by Caltrans", kind: "system" });
    } else if (n === 1) entries.push({ at: ms(e.effective) || seen, label: `${name} posted`, detail: chainExtent(v) });
    else if (before && before.status !== "ACTIVE") entries.push({ at: ms(e.effective) > ms(before.effective) ? ms(e.effective) : seen, label: `${name} posted again`, detail: chainExtent(v) });
    // Timed by when Grid saw the new stretch, so it is Grid's clock, not the source's.
    else if (before && chainExtent(v) && chainExtent(was) !== chainExtent(v)) entries.push({ at: seen, label: `Now ${chainExtent(v)}`, detail: `${chainExtent(was) ? `was ${chainExtent(was)} · ` : ""}seen by Grid`, kind: "system" });
  });
  // What the report itself says of the current posting, when no loaded revision already does.
  // Without that revision the stretch it was posted with is not known (today's may differ), so none is given.
  if (Number.isFinite(began) && !entries.some((e) => e.at === began && /posted/.test(e.label))) entries.push({ at: began, label: `${level} posted` });
  if (Number.isFinite(ended) && !entries.some((e) => e.label === "Lifted" && Math.abs(e.at - ended) < 60_000)) entries.push({ at: ended, label: "Lifted", detail: "no longer listed by Caltrans", kind: "system" });
  return {
    subtitle: [c.highway, chainExtent(c), c.direction].filter(Boolean).join(" · "),
    // Caltrans's own time for the posting; the lifting is when Grid stopped seeing it listed.
    when: Number.isFinite(ended) ? `Lifted ${stamp(ended)} PT` : Number.isFinite(began) ? `Posted ${stamp(began)} PT` : undefined,
    place: c.from?.place,
    stats: [
      { label: "Requirement", value: c.level || "Not given", sub: chainRequirement(c.level) },
      { label: report.status === "ACTIVE" ? "In effect for" : "Was in effect", value: Number.isFinite(began) ? duration((Number.isFinite(ended) ? ended : now) - began) : "Not known",
        sub: !Number.isFinite(began) ? undefined : Number.isFinite(ended) ? `from ${stamp(began)} to ${stamp(ended)} PT` : `since ${stamp(began)} PT` },
      { label: "Checkpoints", value: String(signs.length), sub: c.inferred ? "Stretch inferred from nearby signs" : "Signed by Caltrans" },
    ],
    // Once lifted, the signs are as they last stood: no "since", which would read as still showing.
    sections: [{ title: Number.isFinite(ended) ? "Checkpoints when last posted" : "Checkpoints", items: signs.map((s) => ({ label: [text(String(s.place || "Checkpoint").toLowerCase()), s.direction].filter(Boolean).join(" · "), value: [s.level, s.since ? `${Number.isFinite(ended) ? "from" : "since"} ${clock.format(ms(s.since))}` : ""].filter(Boolean).join(" · ") })) }],
    identifiers: [],
    ...moments([
      { at: firstSaved(revisions, report), label: "First saved by Grid", kind: "system" },
      ...notLoaded(revisions, complete),
      ...entries,
    ], now),
  };
}

type RoadCause = { status?: string; source?: string; eventId?: string; text?: string };
type RoadSegment = { roadId?: string; name?: string; section?: string; status?: string; beyond?: { name?: string; side?: string; status?: string; seasonal?: boolean | null }[]; causes?: RoadCause[]; chains?: { level?: string; eventId?: string }[] };
/**
 * What set a road's status, in the API's terms: where it came from and, for an
 * incident, its log number. The words of an incident are on its own report
 * (linked under Related); only a Caltrans road condition carries text here.
 */
export function roadCauseText(c: RoadCause): string {
  const id = (c.eventId ?? "").replace(/^[a-z-]+:/, "");
  const from = c.source === "incident" ? (id ? `CHP incident ${id}` : "A CHP incident")
    : c.source === "lane_closure" ? "A Caltrans lane closure"
    : c.source === "road_condition" ? "Caltrans road conditions"
    : c.source ? humanize(c.source) : "Not stated";
  return c.text ? `${from}: ${c.text}` : from;
}
const roadStatusText = (v?: string) => ({ OPEN: "Open", CLOSED: "Closed", RESTRICTED: "Restricted", MAINTENANCE: "Roadwork" } as Record<string, string>)[v ?? ""] ?? "Not known";

/**
 * A monitored road: an event that never ends, revised when the road closes or
 * reopens, chains are required or lifted on it, or a closure past its end
 * starts or ends. The timeline is those changes. Chains are a fact beside
 * the status (a road under chains is open), so they are their own figure. How long it has had its status is known only when the
 * revision where it changed is loaded; otherwise it is "at least" as long as
 * the record reaches.
 */
function roadSegment(report: Report, revisions: Revision[], now: number, complete: boolean): Profile {
  const r = report.roadSegment as RoadSegment;
  // Chains are on the record from ROAD_CHAINS_ON_RECORD_FROM. An older revision lists none whatever the road was under: not known.
  const recorded = revisions.filter((v) => ms(v.ingestedAt || v.observedAt) >= ROAD_CHAINS_ON_RECORD_FROM), chainsKnown = new Set<Report>(recorded.map((v) => v.event));
  const fields = (e: Report) => {
    const v = e.roadSegment as RoadSegment | undefined;
    // "Because" only once the API sends causes: an older revision has none, and that is not "no cause".
    return { Road: v ? roadStatusText(v.status) : undefined, Chains: v && chainsKnown.has(e) ? (roadChainLevel(v) ? `${roadChainLevel(v)} required` : "None") : undefined, "Past the end": v ? (v.beyond ?? []).map((b) => b.name).filter(Boolean).join("; ") || "No closure" : undefined,
      Because: v?.causes?.length ? v.causes.map(roadCauseText).join("; ") : undefined };
  };
  const all = changes(revisions, fields).filter((e) => !/^(Status|Severity):/.test(e.label));
  const held = heldSince(revisions, (e) => (e.roadSegment as RoadSegment | undefined)?.status, r.status, complete);
  const chains = roadChainLevel(r);
  let chainsHeld = chains ? heldSince(recorded, (e) => roadChainLevel(e.roadSegment as RoadSegment | undefined), chains, complete) : undefined;
  // Held through every revision that records chains, and the one before them is loaded: "at least" since recording began.
  if (chainsHeld?.kind === "loaded" && recorded.length < revisions.length) chainsHeld = { ...chainsHeld, kind: "recorded" };
  const cutoff = now - BURN_WINDOW_DAYS * DAY;
  const recent = all.filter((e) => e.at >= cutoff), older = all.length - recent.length;
  return {
    subtitle: [r.name, r.section].filter(Boolean).join(" · "),
    // A standing state has no report time: say how long it has stood, as far as that is known.
    when: !held ? "Monitored road" : held.kind === "changed" ? `${roadStatusText(r.status)} since ${dayLabel.format(held.at)}, ${clock.format(held.at)} PT` : `${roadStatusText(r.status)} for at least ${duration(now - held.at)}`,
    stats: [
      { label: "Road", value: roadStatusText(r.status), sub: !held ? undefined : held.kind === "changed" ? `for ${duration(now - held.at)}, ${heldNote(held)}` : `for at least ${duration(now - held.at)} · ${heldNote(held)}` },
      // Only while a requirement is on record: "None" every day of the year is not a figure.
      ...(chains ? [{ label: "Chains", value: `${chains} required`, sub: !chainsHeld ? undefined : chainsHeld.kind === "changed" ? `for ${duration(now - chainsHeld.at)}, ${heldNote(chainsHeld)}` : `for at least ${duration(now - chainsHeld.at)} · ${heldNote(chainsHeld)}` }] : []),
      ...(r.beyond ?? []).map((b) => ({ label: b.side === "START" ? "Before the start" : "Past the end", value: roadStatusText(b.status), sub: [b.name, b.seasonal === true ? "seasonal closure" : ""].filter(Boolean).join(" · ") || undefined })),
    ],
    sections: r.causes?.length ? [{ title: `Why it is ${roadStatusText(r.status).toLowerCase()}`, items: r.causes.map((c) => ({ label: roadStatusText(c.status), value: roadCauseText(c) })) }] : [],
    identifiers: [],
    ...moments([
      { at: firstSaved(revisions, report), label: "First saved by Grid", kind: "system" },
      ...notLoaded(revisions, complete),
      ...recent,
      ...(older > 0 ? [{ at: cutoff, label: `${plural(older, "earlier change")} not shown`, kind: "system" as const }] : []),
    ], now),
  };
}

type SourceHealth = { sourceId?: string; status?: string; since?: string; error?: string; lastSuccessAt?: string | null };
/** The Sources page's word for a status; one this build does not know is shown as sent, not as "not read". */
export const sourceStatusText = (v?: string) => ({ OK: "Current", STALE: "Stale", UNAVAILABLE: "Unavailable" } as Record<string, string>)[v ?? ""]
  ?? (v && !/UNSPECIFIED|UNKNOWN/.test(v) ? humanize(v) : "Not read yet");

/**
 * One upstream feed's health: an event that never ends and is revised only
 * when the feed's status changes, so its timeline is the feed's outages.
 *
 * `since` is when the status began only once the event has been revised. At
 * revision 1 it is when Grid began recording the feed, so the status is "at
 * least" that old. `lastSuccessAt` is frozen at the last change (the event is
 * not revised while the feed stays healthy), so it is only the last good
 * reading before an outage, and says nothing about a current feed.
 */
function sourceHealth(report: Report, revisions: Revision[], now: number, complete: boolean): Profile {
  const h = report.sourceHealth as SourceHealth;
  const since = ms(h.since), recordedOnly = Number(report.revision) === 1;
  const ordered = [...revisions].sort((a, b) => Number(a.revision) - Number(b.revision));
  // The error is printed once: in "Reason given" for this revision, else at the first turn that
  // gave it. A turn that gave the same text again says so instead of repeating a long error.
  const reason = h.error?.trim() || "";
  const said = new Map<string, string>(reason ? [[reason, "Same reason as given"]] : []);
  const turns: Entry[] = ordered.map((r) => {
    const v = r.event.sourceHealth as SourceHealth | undefined;
    const at = ms(v?.since) || ms(r.observedAt), error = v?.error?.trim() || "";
    const detail = !error || (error === reason && Number(r.revision) === Number(report.revision)) ? undefined : said.get(error) ?? error;
    if (error && !said.has(error) && Number.isFinite(at)) said.set(error, `Same reason as on ${dayLabel.format(at)}, ${clock.format(at)}`);
    return { at, label: Number(r.revision) === 1 ? `Recording began: ${sourceStatusText(v?.status).toLowerCase()}` : sourceStatusText(v?.status), detail, kind: "system" as const };
  });
  const stamp = Number.isFinite(since) ? `${dayLabel.format(since)}, ${clock.format(since)} PT` : "";
  const good = ms(h.lastSuccessAt);
  return {
    when: Number.isFinite(since) ? `${sourceStatusText(h.status)} for ${recordedOnly ? "at least " : ""}${duration(now - since)}` : undefined,
    stats: [
      { label: "Status", value: sourceStatusText(h.status), sub: stamp ? `${recordedOnly ? "recorded since" : "since"} ${stamp}` : undefined },
      ...(h.status === "OK" ? [] : [{ label: "Last good reading", value: Number.isFinite(good) ? ago(good, now) : "None on record", sub: "before this status began" }]),
      // Revisions that only confirmed the state (readings) are not changes, nor is where recording began.
      { label: "Changes on record", value: String(Math.max(0, Number(report.revision) - (Number(report.readings) || 0) - 1)) },
    ],
    sections: reason ? [{ title: "Reason given", items: [{ label: "Error", value: reason }] }] : [],
    // Grid writes the error as the report's text too; it is not quoted a second time.
    originalNote: reason && report.description?.trim() === reason ? "This report's text is the reason given." : undefined,
    identifiers: [],
    ...moments([...notLoaded(revisions, complete), ...turns], now),
  };
}

const PROFILES: Partial<Record<string, (report: Report, revisions: Revision[], now: number, complete: boolean) => Profile>> = {
  WILDFIRE: wildfire, POWER: power, EVACUATION: evacuation, WEATHER_ALERT: weatherAlert, MESH: meshNode, BURN_STATUS: burnStatus,
  CHAIN_CONTROL: chainControl, ROAD_SEGMENT: roadSegment, SOURCE_HEALTH: sourceHealth,
};

/**
 * The profile for a report's type, or undefined (render generic details instead).
 *
 * `complete` says whether `revisions` is the report's whole history (every
 * page loaded, no load pending or failed). When it is not, a profile does not
 * state a duration or a beginning the loaded part cannot support.
 */
export function reportProfile(report: Report, revisions: Revision[] = [], now = Date.now(), { complete = true }: { complete?: boolean } = {}): Profile | undefined {
  const detail = { WILDFIRE: report.wildfire, POWER: report.power, EVACUATION: report.evacuation, WEATHER_ALERT: report.weatherAlert, MESH: report.mesh, BURN_STATUS: report.burnStatus, CHAIN_CONTROL: report.chainControl, ROAD_SEGMENT: report.roadSegment, SOURCE_HEALTH: report.sourceHealth }[report.layer as string];
  const profile = report.layer === "ROAD_INCIDENT" && report.roadIncident
    ? (report.roadIncident.closure ? roadClosure : roadIncident)(report, revisions, now)
    : detail ? PROFILES[report.layer]?.(report, revisions, now, complete) : undefined;
  if (!profile) return undefined;
  // Absence of information is not a callout: drop unknown tiles (keep at least one).
  const known = profile.stats.filter((stat) => !/^(not reported|not given|unknown|none reported)$/i.test(stat.value));
  profile.stats = known.length ? known : profile.stats.slice(0, 1);
  // Identifiers belong in the header meta line, not a card of their own.
  const ids = profile.sections.find((section) => section.title === "Identifiers");
  profile.sections = profile.sections.filter((section) => section !== ids);
  profile.identifiers.push(...(ids?.items ?? []).filter((item) => has(item.value)).map((item) => `${item.label} ${item.value}`));
  // Empty values and sections are dropped, so a sparse source does not show blank rows.
  profile.sections = profile.sections
    .map((section) => ({ ...section, items: section.items.filter((item) => (item.list ? item.list.length : item.identifiers ? item.identifiers.length : has(item.value))) }))
    .filter((section) => section.items.length);
  return profile;
}

/** Generic timeline for types without a profile: report, first save, status changes, now. */
export function genericTimeline(report: Report, revisions: Revision[], now = Date.now()) {
  return moments([...common(report, revisions), ...changes(revisions, () => ({})), { at: ms(report.expires), label: "Expires" }], now);
}
