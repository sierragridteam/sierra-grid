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
import { linkLook, linkStrength } from "./mesh-fleet.ts";
import { nameText } from "./mesh-messages.ts";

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
    return { retry: false, text: answer.waiting ? `Service busy. Asking again in ${plural(answer.waiting.seconds, "second")} (try ${answer.waiting.attempt + 1} of ${answer.waiting.of}).` : `Reading ${what}…` };
  if (answer.state === "busy") return { retry: true, text: `Service busy after ${RETRY_TRIES} tries: ${what} was not read.` };
  return { retry: true, text: `${What} could not be read.` };
}

// ---- The window --------------------------------------------------------------

export type Window = { from: string; to: string; windowShortened?: boolean; keptSince?: string | null };
/** The hours an answer covers, as answered: "Dec 10, 04:00 to Dec 11, 04:00 PT". */
export function windowText(w: Window): string {
  const from = ms(w.from), to = ms(w.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "The service did not say which hours it read.";
  if (to <= from) return "No whole hour of the record is covered yet.";
  const hours = Math.round((to - from) / 3_600_000);
  const same = dayOf.format(from) === dayOf.format(to);
  const span = `${dated.format(from)} to ${same ? clock.format(to) : dated.format(to)} PT`;
  // Whole hours; fewer than asked when the gateways recorded more than one answer reads.
  return w.windowShortened ? `${span} (${plural(hours, "hour")}, shortened)` : span;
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
 * Why a node or gateway is not on the map, as a short label; "" when it is
 * placed. "No position" is said only of one whose report was read and has
 * none; "Not placed" when the positions could not be read, or not to their
 * end; "No report" when the events list does not hold it.
 */
export function unplaced(places: Placed, id: string): string {
  if (where(places, id)) return "";
  if (places.read === "failed") return "Not placed";
  if (places.has(id.toLowerCase())) return "No position";
  return places.read === "partial" ? "Not placed" : "No report";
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
};
export const signalText = (snr: number, rssi: number) =>
  [Number.isFinite(snr) ? `SNR ${signed(Math.round(snr * 10) / 10)} dB` : "", Number.isFinite(rssi) ? `RSSI ${signed(Math.round(rssi))} dBm` : ""].filter(Boolean).join(" · ");
function prefixWords(_prefix: string, candidates: number): string {
  return candidates > 1 ? `1 of ${candidates}` : candidates === 1 ? "1 known" : "Unknown";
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
    const at = where(places, r.radio.id), why = unplaced(places, r.radio.id);
    return { id: r.radio.id.toLowerCase(), name: gatewayName(r.radio.name), at, where: why, packets: r.packets, copies: r.copies, nodes: named, prefixes: prefixes.sort((a, b) => b.packets - a.packets), fromSender, truncated: r.truncated };
  });
}

// ---- One gateway's page ---------------------------------------------------------

/** Over the list of gateways. */
export const ABOUT = "Choose a gateway to see the repeaters it receives directly.";
/** Everything longer than a label, said once and kept folded on the page. */
export const ABOUT_DATA: string[] = [
  "One way: a line is the gateway receiving the repeater. Nothing says the repeater receives the gateway.",
  "A packet carries only the first bytes of the last repeater's key. A repeater is named when exactly one known node has them. “1 of 4” means four do, “1 known” that one byte names nobody, “Unknown” that no node on record has them; none of these is drawn.",
  "Line colour is the signal the packets arrived at; a thicker line is more packets. “No position”: the node shares none. “Not placed”: positions could not be read. “No report”: the node's report has expired.",
  "A gateway records only while its host is not using it, so a repeater missing here is not out of reach. Figures cover whole hours; “Top 50” marks a gateway with more rows than the service lists.",
];
/** How many prefixes show before the rest fold away. */
export const PREFIXES_SHOWN = 4;

// ---- Which gateways hear a node (shown in the node's own report) -------------------

export type ReachOf = Window & { node: Ref; adverts: number; advertsCapped: boolean; radiosAsked: number;
  radios: { radio: Ref; adverts: number; copies: number; hopsMin: number | null; hopsMedian: number | null; hopsMax: number | null; firstHeardAt: string; lastHeardAt: string }[] };
/** A gateway's hops to a node: "Direct", "3 hops", "2 to 5 hops, typically 3". */
export function hopsRange(min: number | null, median: number | null, max: number | null): string {
  if (min === null || min === undefined || max === null || max === undefined) return "Hops not recorded";
  if (max === 0) return "Direct";
  if (min === max) return plural(max, "hop");
  return `${min} to ${plural(max, "hop")}${median === null || median === undefined ? "" : `, typically ${median}`}`;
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
  const capped = "Newest 2,000 announcements only";
  if (!gateways.length && answer.advertsCapped) title = "No gateway listed";
  // Nobody was asked: there was no gateway to hear it or not.
  else if (!gateways.length && !(answer.radiosAsked > 0)) { title = "Not known"; lines.push("None listening"); }
  else if (!gateways.length) { title = "No gateway recorded it"; lines.push("Not proof it is out of reach"); }
  else {
    title = `Heard by ${plural(gateways.length, "gateway")}`;
    if (others > 0) lines.push(`${plural(others, "other gateway")}: none on record`);
  }
  if (answer.advertsCapped) lines.push(capped);
  return { id, name, title, lines, gateways };
}

// ---- The map -----------------------------------------------------------------

type Feature = { type: "Feature"; geometry: { type: "Point"; coordinates: Position } | { type: "LineString"; coordinates: Position[] }; properties: Record<string, unknown> };
/**
 * What is drawn for one gateway: the gateway, each named node it hears that
 * shares a position, and a line between them. Its width is the node's share
 * of the gateway's packets, drawn as on the Mesh map: all of it is of the last
 * day. The signal is beside each name in the list.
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
      ...linkLook({ observations: n.packets, lastSeen: 0 }, busiest, 0), z: 3 } });
    points.push({ type: "Feature", geometry: { type: "Point", coordinates: n.at }, properties: { id: `node:${n.id}`, kind: "node", node: n.id, label: n.name, shortLabel: n.name.replace(/^SIERRA /, ""), description: `${plural(n.packets, "packet")} heard directly by the gateway.`, radius: 6, z: 5, focus: true } });
  }
  return [...lines, ...points];
}

/**
 * How usual the way a packet came in is: the share of a gateway's packets, in
 * the last day it answers for, that reached it through the same last repeater.
 * Undefined for a packet from before that day, or a repeater not told apart.
 */
export function lastHopShare(answer: HeardFrom | undefined, copy: { radio: { id: string }; heardAt: string; path: { prefix: string; node: { id: string } | null }[] }): number | undefined {
  const last = copy.path.at(-1), radio = answer?.radios.find((r) => nodeKey(r.radio.id) === nodeKey(copy.radio.id));
  if (!answer || !last?.node || !radio?.packets || !(Date.parse(copy.heardAt) >= Date.parse(answer.from))) return undefined;
  const through = radio.heardFrom.filter((h) => h.node && nodeKey(h.node.id) === nodeKey(last.node!.id)).reduce((n, h) => n + h.packets, 0);
  return through ? through / radio.packets : undefined;
}
