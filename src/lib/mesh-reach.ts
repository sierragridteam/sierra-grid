/**
 * What a gateway hears: what the page says and draws about the repeaters
 * each gateway radio receives directly, and about which gateways hear one
 * node's announcements. Pure, so every word and every line on the map is
 * tested.
 *
 * The rules, which are the product's:
 * - A heard-from row is a key prefix, not a node. It is a node only when the
 *   service names one; a line is drawn only for a named node that shares a
 *   position, from a gateway that shares one. Every other row is listed
 *   beside the map and never drawn.
 * - Everything here is one way: what a gateway RECEIVED. It says nothing of
 *   whether the gateway reaches the node.
 * - A gateway that is not in the answer recorded nothing in the window. That
 *   is not "hears nobody", and for a gateway that was not reporting it is
 *   unknown.
 * - A node no gateway recorded is not out of reach: it may not have
 *   announced, or no gateway was listening.
 * - The window is whole hours, and the service may shorten it; the page says
 *   the window it was answered, not the one it asked for.
 * - A busy service (503) is waited for a bounded number of times and then
 *   said to be busy. It is never an empty answer.
 */
import { regionTimeZone } from "./time.ts";
import { linkStrength, linkWeight, strengthTone } from "./mesh-fleet.ts";
import { nameText } from "./mesh-messages.ts";
import { dayAndMinute } from "./mesh-packets.ts";

const ms = (value: unknown) => (typeof value === "string" && value ? Date.parse(value) : NaN);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : String(n));
const dated = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const clock = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayOf = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, month: "short", day: "numeric" });

// ---- A busy service ----------------------------------------------------------

/** How long to wait when the answer names no usable time: what the Grid itself sends. */
export const RETRY_DEFAULT_S = 5;
/** No single wait is longer than this: a reader will not sit through a longer one, and the page says busy instead. */
export const RETRY_MAX_S = 30;
/** How many times a busy answer is asked again before the page says the service is busy. */
export const RETRY_TRIES = 4;
/**
 * The wait a refused request asks for, in milliseconds; `undefined` when the
 * error is not "busy, ask again" (anything but a 503). `Retry-After` is
 * seconds as a string, can be absent and can be an HTTP date: only a finite,
 * non-negative number of seconds is taken, else the default. Never less than
 * a second: "0" would make the tries one burst, which is what a busy service
 * least needs.
 */
export const RETRY_MIN_S = 1;
export function retryDelayMs(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || Number((error as { status?: unknown }).status) !== 503) return undefined;
  const raw = (error as { retryAfter?: unknown }).retryAfter;
  const s = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Math.min(Math.max(Number.isFinite(s) && s >= 0 ? s : RETRY_DEFAULT_S, RETRY_MIN_S), RETRY_MAX_S) * 1000;
}
export type Answer<T> = { state: "loading"; waiting?: { seconds: number; attempt: number; of: number } } | { state: "busy" } | { state: "failed" } | { state: "ready"; value: T };
/**
 * Read something the service may refuse while busy. A 503 is waited for as
 * long as it asks and read again, up to `tries` reads in all; after that the
 * answer is `busy`. Any other failure is `failed` at once. `sleep` and
 * `onWait` are the caller's, so a page can show the wait and a test need not
 * take it.
 */
export async function readWithRetry<T>(read: () => Promise<T>, options: { tries?: number; sleep: (ms: number) => Promise<void>; onWait?: (wait: { seconds: number; attempt: number; of: number }) => void; aborted?: () => boolean }): Promise<Answer<T>> {
  const tries = Math.max(1, options.tries ?? RETRY_TRIES);
  for (let attempt = 1; ; attempt++) {
    try { return { state: "ready", value: await read() }; }
    catch (error) {
      if (options.aborted?.()) return { state: "failed" };
      const wait = retryDelayMs(error);
      if (wait === undefined) return { state: "failed" };
      if (attempt >= tries) return { state: "busy" };
      options.onWait?.({ seconds: Math.ceil(wait / 1000), attempt, of: tries });
      await options.sleep(wait);
      if (options.aborted?.()) return { state: "failed" };
    }
  }
}
/** What the page says while a read is waiting, refused or failed. `what` names the thing read ("who each gateway hears"). */
export function answerWords(answer: Answer<unknown>, what: string): { text: string; retry: boolean } | undefined {
  if (answer.state === "ready") return undefined;
  const What = what[0].toUpperCase() + what.slice(1);
  if (answer.state === "loading")
    return { retry: false, text: answer.waiting ? `The service is busy. Asking again for ${what} in ${plural(answer.waiting.seconds, "second")} (try ${answer.waiting.attempt + 1} of ${answer.waiting.of}).` : `Reading ${what}…` };
  if (answer.state === "busy") return { retry: true, text: `The service is busy and did not answer after ${RETRY_TRIES} tries. ${What} was not read: nothing here means “none”.` };
  return { retry: true, text: `${What} could not be read. Nothing here means “none”.` };
}

// ---- The window --------------------------------------------------------------

export type Window = { from: string; to: string; windowShortened?: boolean; keptSince?: string | null };
/** The hours an answer covers, as answered: "Dec 10, 04:00 to Dec 11, 04:00 PT (24 whole hours)". */
export function windowText(w: Window): string {
  const from = ms(w.from), to = ms(w.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "The service did not say which hours it read.";
  if (to <= from) return "No whole hour of the record is covered yet.";
  const hours = Math.round((to - from) / 3_600_000);
  const same = dayOf.format(from) === dayOf.format(to);
  const span = `${dated.format(from)} to ${same ? clock.format(to) : dated.format(to)} PT (${plural(hours, "whole hour")})`;
  return w.windowShortened ? `${span}. The service read fewer hours than asked because the gateways recorded more than one answer reads; the figures are for these hours only.` : `${span}. The hour in progress is not counted.`;
}

// ---- Where things are --------------------------------------------------------

export type Position = [number, number];
/**
 * Where nodes are, and how far that was read: `read` (the whole list),
 * `partial` (the list was cut short, so a node missing from it may have a
 * position) or `failed` (nothing is known of anybody's position). A bare map
 * counts as read.
 */
export type Placed = Map<string, { name: string; at?: Position }> & { read?: "read" | "partial" | "failed" };
type NodeEvent = { id: string; headline?: string; mesh?: { name?: string } | null; geometry?: { centroid?: { lat: number; lng: number } | null } | null };
/**
 * Every mesh node the events list serves, by id, with the position it shares
 * if it shares one. A node missing here (its report has expired, or the list
 * could not be read) cannot be placed, and one at 0,0 shares no position.
 */
export function placeIndex(events: NodeEvent[], read: NonNullable<Placed["read"]> = "read"): Placed {
  const out: Placed = Object.assign(new Map(), { read });
  for (const e of events) {
    const c = e.geometry?.centroid;
    const at = c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && (c.lat !== 0 || c.lng !== 0) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180 ? [c.lng, c.lat] as Position : undefined;
    out.set(e.id.toLowerCase(), { name: e.mesh?.name || e.headline || "", at });
  }
  return out;
}
const where = (places: Placed, id: string) => places.get(id.toLowerCase())?.at;
/**
 * Why a node or gateway is not on the map, as words that follow its name
 * ("shares no position"); "" when it is placed. "Shares no position" is said
 * only of one whose report was read and has none: a failed or cut-short read
 * of the positions is said as that.
 */
export function unplaced(places: Placed, id: string): string {
  if (where(places, id)) return "";
  if (places.read === "failed") return "could not be placed: where the nodes are could not be read";
  if (places.has(id.toLowerCase())) return "shares no position";
  if (places.read === "partial") return "could not be placed: the list of nodes was not read to its end";
  return "has no report on record (it may have expired), so no position";
}
const gatewayName = (name: string) => nameText(name) || "A gateway without a name";
const nodeName = (name: string, places: Placed, id: string) => nameText(name) || nameText(places.get(id.toLowerCase())?.name) || `Node ${nodeKey(id).slice(0, 8)}`;
/** A node's public key, from its event id (`meshcore:<key>`). */
export const nodeKey = (id: string) => id.replace(/^meshcore:/i, "").toLowerCase();

// ---- Who each gateway hears ----------------------------------------------------

type Ref = { id: string; name: string };
export type HeardFrom = Window & {
  radios: { radio: Ref; packets: number; copies: number; rows: number; truncated: boolean;
    heardFrom: { prefix: string; candidates: number; fromSender: boolean; node: Ref | null; packets: number; copies: number; snrMedian: number; rssiMedian: number; lastHeardAt: string }[] }[];
};
export type HeardNode = { id: string; name: string; prefixes: string[]; packets: number; copies: number; snr: number; rssi: number; signal: string; strength: "strong" | "fair" | "weak"; lastHeardAt: number; at?: Position;
  /** Why it is not drawn; "" when it is placed. */
  where: string };
export type HeardPrefix = { prefix: string; packets: number; copies: number; text: string };
export type GatewayHears = {
  id: string; name: string; at?: Position; packets: number; copies: number;
  /** Why the gateway is not on the map; "" when it is. */
  where: string;
  /** Rows the service names a node for, added up by node, most packets first. */
  nodes: HeardNode[];
  /** Rows that are a prefix and no single node. Listed, never drawn. */
  prefixes: HeardPrefix[];
  /** Copies with no repeater on their path: heard from the sender itself, which is never known. */
  fromSender?: { packets: number; copies: number };
  /** The service lists a bounded number of rows a gateway. */
  truncated: boolean;
  /** Said under the gateway's name when part of it cannot be drawn. */
  notes: string[];
};
export const signalText = (snr: number, rssi: number) =>
  [Number.isFinite(snr) ? `SNR ${signed(Math.round(snr * 10) / 10)} dB` : "", Number.isFinite(rssi) ? `RSSI ${signed(Math.round(rssi))} dBm` : ""].filter(Boolean).join(" · ");
function prefixWords(prefix: string, candidates: number): string {
  const bytes = prefix.length / 2;
  if (candidates > 1) return `one of ${candidates} nodes whose key starts ${prefix}`;
  if (candidates === 1) return bytes < 2 ? `one known node's key starts ${prefix}, but one byte does not name it` : `one known node's key starts ${prefix}; the service does not name it`;
  return `no node on record has a key starting ${prefix}`;
}
/**
 * A row is a node's only when the service names one AND the prefix could name
 * one: two bytes or more, carried by a single known node. The page checks the
 * second itself, so a row that names a node for a one-byte or shared prefix
 * is listed as the prefix it is and never drawn.
 */
export const namesNode = (row: { prefix: string; candidates: number; node: unknown }) => !!row.node && row.prefix.length >= 4 && row.candidates <= 1;
/**
 * Each gateway's rows, read as far as they can be: named nodes added up (a
 * repeater can come under `e1`, `e11a` and `e11a04`, and only the rows the
 * service names are taken as its), the rest kept as prefixes.
 */
export function heardFromView(answer: HeardFrom, places: Placed): GatewayHears[] {
  return answer.radios.map((r) => {
    const nodes = new Map<string, HeardNode & { top: number }>(), prefixes: HeardPrefix[] = [];
    let fromSender: GatewayHears["fromSender"];
    for (const row of r.heardFrom) {
      if (row.fromSender) { fromSender = { packets: (fromSender?.packets ?? 0) + row.packets, copies: (fromSender?.copies ?? 0) + row.copies }; continue; }
      if (!row.node || !namesNode(row)) { prefixes.push({ prefix: row.prefix || "??", packets: row.packets, copies: row.copies, text: prefixWords(row.prefix || "??", row.candidates) }); continue; }
      const id = row.node.id.toLowerCase(), had = nodes.get(id);
      // The signal is a median the rows cannot be combined into: the row with the most packets speaks for the node.
      const lead = !had || row.packets > had.top;
      nodes.set(id, {
        id, name: nodeName(row.node.name, places, id), where: unplaced(places, id), prefixes: [...(had?.prefixes ?? []), row.prefix],
        packets: (had?.packets ?? 0) + row.packets, copies: (had?.copies ?? 0) + row.copies,
        snr: lead ? row.snrMedian : had!.snr, rssi: lead ? row.rssiMedian : had!.rssi, signal: "", strength: "weak",
        lastHeardAt: Math.max(had?.lastHeardAt ?? -Infinity, ms(row.lastHeardAt)), at: where(places, id), top: Math.max(had?.top ?? 0, row.packets),
      });
    }
    const named = [...nodes.values()].map(({ top: _top, ...n }) => ({ ...n, signal: signalText(n.snr, n.rssi), strength: linkStrength(n.snr) })).sort((a, b) => b.packets - a.packets || a.name.localeCompare(b.name));
    const at = where(places, r.radio.id), why = unplaced(places, r.radio.id), off = named.filter((n) => !n.at), notes: string[] = [];
    if (places.read === "failed") notes.push("Where the nodes are could not be read, so nothing this gateway hears is drawn. That is not “shares no position”.");
    else if (!at) notes.push(`This gateway ${why}, so nothing it hears is drawn on the map.`);
    else if (off.length) notes.push(`${plural(off.length, "node")} it hears ${off.length === 1 ? "is" : "are"} not drawn: ${[...new Set(off.map((n) => n.where))].join("; ")}.`);
    if (r.truncated) notes.push("The service lists a gateway's 50 busiest rows; this one has more.");
    return { id: r.radio.id.toLowerCase(), name: gatewayName(r.radio.name), at, where: why, packets: r.packets, copies: r.copies, nodes: named, prefixes: prefixes.sort((a, b) => b.packets - a.packets), fromSender, truncated: r.truncated, notes };
  });
}
/** Over the page when the record cannot carry a "none": no listed gateway is reporting. */
export const NONE_REPORTING = "No gateway radio is reporting now. A gateway with nothing here is not a gateway that hears nobody.";

// ---- One gateway's page ---------------------------------------------------------

/**
 * A gateway as the list of gateways shows it: what it hears in a line, or why
 * nothing is said. `heard`: it is in the answer. `nothing`: it is reporting
 * and recorded nothing nameable in these hours. `silent`: it has not reported
 * what it hears, so that is unknown. `unknown`: nothing can be said yet, or at
 * all (a read is under way, failed, or the record is not current).
 */
export type GatewayChoice = { key: string; name: string; line: string; kind: "heard" | "nothing" | "silent" | "unknown" };
/** A gateway radio a monitor reads: the Mesh page's own list of gateways (`mesh-monitors.ts`). */
export type Monitored = { key: string; name: string };
/** What the gateways' record says of each radio, and whether it could be read. */
export type Listed = { state: "loading" | "failed" | "ready"; receivers: { id: string; name: string; lastHeardHour?: string | null }[];
  /** Ids of the radios reporting now; `undefined` when the record is not current, so nobody is said to be or not to be. */
  reportingIds?: string[] };
/**
 * Every gateway the explorer names anywhere: those in the answer, then those
 * the Mesh page lists from the monitors' readings, then those the gateways'
 * record lists. One that is not in the answer is never "hears nobody": it
 * recorded nothing, or it has not reported what it hears and that is unknown.
 * `heard` is `undefined` until the answer is read: then only names are given.
 */
export function gatewayChoices(heard: GatewayHears[] | undefined, monitored: Monitored[], listed: Listed): GatewayChoice[] {
  const out = new Map<string, GatewayChoice>();
  for (const g of heard ?? []) out.set(nodeKey(g.id), { key: nodeKey(g.id), name: g.name, kind: "heard",
    line: `${plural(g.nodes.length, "repeater")} heard directly${g.prefixes.length ? ` · ${plural(g.prefixes.length, "prefix", "prefixes")} that ${g.prefixes.length === 1 ? "names" : "name"} no single node` : ""}` });
  const on = listed.reportingIds && new Set(listed.reportingIds.map((id) => nodeKey(id)));
  const record = new Map(listed.receivers.map((r) => [nodeKey(r.id), r]));
  const absent = (key: string, name: string): GatewayChoice => {
    if (!heard || listed.state === "loading") return { key, name, kind: "unknown", line: "" };
    if (listed.state === "failed") return { key, name, kind: "unknown", line: "Not in the answer for these hours. Whether it is reporting could not be read, so nothing is concluded." };
    if (!on) return { key, name, kind: "unknown", line: "Not in the answer for these hours. The gateways' record is not current, so nothing is concluded." };
    if (on.has(key)) return { key, name, kind: "nothing", line: "Reporting, and recorded nothing it could name a last repeater for in these hours. That is not “hears nobody”." };
    const last = ms(record.get(key)?.lastHeardHour ?? "");
    return { key, name, kind: "silent", line: Number.isFinite(last)
      ? `${name} has not reported what it hears since ${dayAndMinute(last)}. What it hears now is unknown, not nothing.`
      : `${name} has not reported what it hears: it is not in the gateways' record. What it hears is unknown, not nothing.` };
  };
  for (const m of monitored) { const key = nodeKey(m.key); if (!out.has(key)) out.set(key, absent(key, gatewayName(m.name))); }
  for (const r of listed.receivers) { const key = nodeKey(r.id); if (!out.has(key)) out.set(key, absent(key, gatewayName(r.name))); }
  return [...out.values()];
}
/** The page for one gateway: its record, or the plain statement of why there is none to show. `undefined` when the key is no gateway the explorer names. */
export type GatewayPage = { key: string; name: string; title: string; hears?: GatewayHears; statement?: { title: string; text: string } };
export function gatewayPage(key: string, heard: GatewayHears[], choices: GatewayChoice[]): GatewayPage | undefined {
  const hears = heard.find((g) => nodeKey(g.id) === key), choice = choices.find((c) => c.key === key);
  if (hears) return { key, name: hears.name, title: `What ${hears.name} hears`, hears };
  if (!choice) return undefined;
  const title = `What ${choice.name} hears`;
  if (!choice.line) return { key, name: choice.name, title };
  return { key, name: choice.name, title, statement: { title: choice.kind === "nothing" ? "Recorded nothing in these hours" : "Not known", text: choice.line } };
}
/** Before a gateway's name is known, and for a key that may be no gateway: nobody is called "this gateway". */
export const GATEWAY_TITLE = "What a gateway hears";
/** A key that is in no list that was read, when another list could not be read to say whether it is a gateway. */
export const NOT_IDENTIFIED = { title: "Not known", text: "This radio is not in the answer for these hours, and not every list of gateways could be read, so whether it is a gateway is not known." };
/**
 * Under an empty list of gateways. "None is listed" is said only when the
 * answer, the gateways' record and the monitors' list were all read; a read
 * under way says nothing ("") and a failed one says so.
 */
export function noGatewaysText(reads: { record: "loading" | "failed" | "ready"; monitors: "loading" | "failed" | "partial" | "read"; current: boolean }): string {
  if (reads.record === "loading" || reads.monitors === "loading") return "";
  const failed = [reads.record === "failed" ? "the gateways' record" : "", reads.monitors === "failed" || reads.monitors === "partial" ? "the list of radios" : ""].filter(Boolean);
  if (failed.length) return `No gateway is in the answer for these hours, and ${failed.join(" and ")} could not be read${reads.monitors === "partial" && failed.length === 1 ? " to its end" : ""}. Nothing is concluded from that.`;
  if (!reads.current) return "No gateway is in the answer for these hours. Nothing is concluded from that.";
  return "No gateway is in the answer for these hours, and none is listed. That is what was recorded, not “hears nobody”.";
}
/** More gateways than this and the switch is a link to the list, not a row of buttons. */
export const SWITCH_MAX = 5;
/** One sentence under the title; everything else is in `HOW_TO_READ`. */
export const GATEWAY_LEAD = "The repeaters this gateway radio received packets from directly: what it heard, never what it can reach.";
/** Over the list of gateways. */
export const ABOUT = "Choose a gateway radio to see which repeaters it receives directly.";
export const HOW_TO_READ: { term: string; text: string }[] = [
  { term: "One way", text: "A line is the gateway receiving the repeater. Nothing says the repeater receives the gateway." },
  { term: "Names are inferred", text: "A packet carries only the first bytes of the last repeater's key. A name is given when exactly one known node's key starts with them; a one-byte prefix, or one several nodes share, is listed and never drawn." },
  { term: "Lines", text: "Colour is the signal the packets arrived at; a thicker line is more packets." },
  { term: "Missing", text: "A gateway records only while its host is not using it, so a repeater missing here is not out of reach." },
];
/** How many prefixes show before the rest fold away. */
export const PREFIXES_SHOWN = 4;
/** Under the map: how much of what this gateway heard could be drawn, and why not the rest. */
export function drawnText(g: GatewayHears, places: Placed): string {
  const drawn = g.at ? g.nodes.filter((n) => n.at).length : 0;
  if (places.read === "failed") return "Where the nodes are could not be read, so nothing is drawn. Nobody is said to share no position; the list is complete.";
  const cut = places.read === "partial" ? " The list of nodes was not read to its end, so some that have a position may be missing from the map." : "";
  if (!g.at) return `This gateway ${g.where}, so nothing is drawn. What it heard is listed.${cut}`;
  if (!drawn) return `No line can be drawn: none of the repeaters named here shares a position. What was heard is listed.${cut}`;
  return `${plural(drawn, "line")} drawn, to the named ${drawn === 1 ? "repeater that shares" : "repeaters that share"} a position.${cut}`;
}

// ---- Which gateways hear a node (shown in the node's own report) -------------------

export type ReachOf = Window & { node: Ref; adverts: number; advertsCapped: boolean; radiosAsked: number;
  radios: { radio: Ref; adverts: number; copies: number; hopsMin: number | null; hopsMedian: number | null; hopsMax: number | null; firstHeardAt: string; lastHeardAt: string }[] };
/** A gateway's hops to a node: "heard directly", "3 hops", "2 to 5 hops, typically 3". */
export function hopsRange(min: number | null, median: number | null, max: number | null): string {
  if (min === null || min === undefined || max === null || max === undefined) return "hops not recorded";
  if (max === 0) return "heard directly";
  if (min === max) return `through ${plural(max, "repeater")}`;
  const typical = median === null || median === undefined ? "" : `, typically ${median}`;
  return `${min === 0 ? "directly, and through up to" : `through ${min} to`} ${plural(max, "repeater")}${typical}`;
}
export type ReachView = {
  id: string; name: string;
  title: string; lines: string[];
  gateways: { id: string; key: string; name: string; adverts: number; hops: string; direct: boolean; lastHeardAt: string }[];
};
/**
 * Which gateways recorded a node's announcements and through how many
 * repeaters. An empty answer is not "out of reach", and the gateways that are
 * not named are not said to be out of reach either.
 */
export function reachOfView(answer: ReachOf): ReachView {
  const id = answer.node.id.toLowerCase(), name = nameText(answer.node.name) || `Node ${nodeKey(id).slice(0, 8)}`;
  const gateways = answer.radios.map((r) => ({ id: r.radio.id.toLowerCase(), key: nodeKey(r.radio.id), name: gatewayName(r.radio.name), adverts: r.adverts, hops: hopsRange(r.hopsMin, r.hopsMedian, r.hopsMax), direct: r.hopsMin === 0, lastHeardAt: r.lastHeardAt }));
  const lines: string[] = [];
  const others = answer.radiosAsked - gateways.length;
  let title: string;
  // Capped figures can be short of the truth, so an empty list under a cap is not a finding about these hours.
  const capped = "Only its newest 2,000 announcements were counted, so this may be short of the truth: a gateway that recorded only earlier ones is not listed.";
  if (!gateways.length && answer.advertsCapped) {
    title = "No gateway is listed for the announcements that were counted";
    lines.push(`${capped} A gateway that is not listed may also be out of reach, may not have been listening, or the node may not have announced while it was.`);
  } else if (!gateways.length) {
    title = "No gateway recorded its announcements in these hours";
    lines.push("That is not proof it is out of reach: it may not have announced, or no gateway was listening when it did.");
  } else {
    title = `${plural(gateways.length, "gateway")} heard its announcements`;
    if (others > 0) lines.push(`${plural(others, "other gateway")} ${others === 1 ? "has" : "have"} none on record: out of reach, not listening then, or no announcement came. The record does not say which.`);
  }
  if (answer.advertsCapped && gateways.length) lines.push(capped);
  return { id, name, title, lines, gateways };
}
/** Under the block in a node's report: the direction, once. */
export const HEARD_BY_NOTE = "This is the node being heard. It says nothing of whether a gateway's transmissions reach it.";

// ---- The map -----------------------------------------------------------------

type Feature = { type: "Feature"; geometry: { type: "Point"; coordinates: Position } | { type: "LineString"; coordinates: Position[] }; properties: Record<string, unknown> };
/**
 * What is drawn for one gateway: the gateway, each named node it hears that
 * shares a position, and a line between them. Its width is the node's share
 * of the gateway's packets, its colour the signal the copies arrived at.
 * Nothing for a gateway that cannot be placed.
 */
export function mapFeatures(g: GatewayHears): Feature[] {
  if (!g.at) return [];
  const busiest = Math.max(1, ...g.nodes.map((n) => n.packets));
  const lines: Feature[] = [], points: Feature[] = [];
  points.push({ type: "Feature", geometry: { type: "Point", coordinates: g.at }, properties: { id: `gateway:${g.id}`, kind: "gateway", node: g.id, label: g.name, shortLabel: g.name.replace(/^SIERRA /, ""), description: `Gateway. ${plural(g.nodes.length, "named node")} heard directly.`, tone: "lake", radius: 8, z: 6, focus: true } });
  for (const n of g.nodes) {
    if (!n.at) continue;
    lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: [n.at, g.at] }, properties: {
      id: `hears:${g.id}:${n.id}`, kind: "hears", gateway: g.id, node: n.id, label: `${g.name} hears ${n.name}`, description: `${plural(n.packets, "packet")}${n.signal ? `, ${n.signal}` : ""}. The node is named by inference from a key prefix.`,
      tone: strengthTone[n.strength], weight: linkWeight(n.packets, busiest), opacity: 0.85, z: 3 } });
    points.push({ type: "Feature", geometry: { type: "Point", coordinates: n.at }, properties: { id: `node:${n.id}`, kind: "node", node: n.id, label: n.name, shortLabel: n.name.replace(/^SIERRA /, ""), description: `${plural(n.packets, "packet")} heard directly by the gateway.`, radius: 6, z: 5, focus: true } });
  }
  return [...lines, ...points];
}
