/**
 * Who the gateways hear: what the page says and draws about the repeaters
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
import type { Reporting } from "./mesh-packets.ts";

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
/** Said once on the page and on a link's card: a name is the service's inference, not something a packet says. */
export const INFERENCE = "A repeater's name here is an inference: a packet carries only the first bytes of the repeater's key, and the service names a node when exactly one known node's key starts with them. A one-byte prefix, or one that several nodes share, is never named or drawn.";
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
/**
 * Gateways the delivery record lists that are not in the heard-from answer.
 * One that is reporting recorded nothing in these hours; for one that is not
 * reporting, what it hears is unknown. Neither is "hears nobody".
 */
export function absentGateways(view: GatewayHears[], listed: Ref[], reportingIds: string[] | undefined): { id: string; name: string; text: string }[] {
  const have = new Set(view.map((g) => g.id)), on = reportingIds && new Set(reportingIds.map((id) => id.toLowerCase()));
  return listed.filter((r) => !have.has(r.id.toLowerCase())).map((r) => ({
    id: r.id.toLowerCase(), name: gatewayName(r.name),
    text: !on ? "Not in this answer. Whether it was listening is not known." : on.has(r.id.toLowerCase()) ? "Recorded nothing it could name a last repeater for in these hours. That is not “hears nobody”." : "Not reporting, so what it hears is unknown. That is not “hears nobody”.",
  }));
}
/** The figures above the map. */
export function heardSummary(view: GatewayHears[]): { gateways: number; nodes: number; prefixes: number; drawn: number } {
  const nodes = new Set(view.flatMap((g) => g.nodes.map((n) => n.id)));
  return { gateways: view.length, nodes: nodes.size, prefixes: view.reduce((n, g) => n + g.prefixes.length, 0), drawn: view.reduce((n, g) => n + (g.at ? g.nodes.filter((x) => x.at).length : 0), 0) };
}
type Figure = { value: string; sub: string };
/** What is known of the gateways' reporting: the record's state, and how many gateways are reporting now. */
export type Listening = { state: Reporting["state"]; reporting: number };
/**
 * Why a zero would not be a finding; "" when it is one. Nothing recorded
 * means something only when at least one gateway was reporting: not when that
 * could not be read, when the record is behind or silent, or when the record
 * is current and no listed gateway is reporting.
 */
export function zeroUnknown(l: Listening): string {
  if (l.state === "loading") return "Checking whether the gateways are reporting…";
  if (l.state === "unknown") return "whether any gateway is reporting could not be read. That is not “none heard”.";
  if (l.state !== "current") return "the gateways' record is not current. That is not “none heard”.";
  return l.reporting > 0 ? "" : "no gateway is reporting now. That is not “none heard”.";
}
const because = (lead: string, why: string) => (why.startsWith("Checking") ? `${lead}. ${why}` : `${lead}, and ${why}`);
/** The two figures about the gateways. With no gateway in the answer, "0" is a finding only while a gateway is reporting. */
export function heardStats(view: GatewayHears[], listening: Listening): { known: boolean; gateways: Figure; nodes: Figure } {
  const sum = heardSummary(view), why = view.length ? "" : zeroUnknown(listening);
  if (why) return { known: false, nodes: { value: "Not known", sub: "" }, gateways: { value: "Not known", sub: because("No gateway is in this answer", why) } };
  if (!view.length)
    return { known: true, nodes: { value: "—", sub: "" }, gateways: { value: "0", sub: "No gateway recorded a repeated packet in these hours. That is what was recorded, not “hears nobody”." } };
  return { known: true, gateways: { value: String(sum.gateways), sub: view.map((g) => g.name).join(" · ") },
    nodes: { value: String(sum.nodes), sub: `named by inference from a key prefix · ${sum.prefixes} more ${sum.prefixes === 1 ? "prefix names" : "prefixes name"} no single node` } };
}
/** "Nodes announced": the service's count, and for none the same rule as the gateways' zero. */
export function announcedStat(answer: Window & { totalNodes: number }, listening: Listening): Figure & { known: boolean } {
  const why = answer.totalNodes > 0 ? "" : zeroUnknown(listening);
  if (why) return { known: false, value: "Not known", sub: because("No node's announcement is in this answer", why) };
  return { known: true, value: String(answer.totalNodes), sub: announcedSub(answer) };
}
/** Over the page when the record cannot carry a "none": the record's own warning, or that no listed gateway is reporting. */
export const NONE_REPORTING = "No gateway radio is reporting now. A gateway with nothing here is not a gateway that hears nobody, and a zero here would not be a finding.";
/** Under the map: how much of what was heard could be drawn, and why not the rest. */
export function drawnText(view: GatewayHears[], places: Placed): string {
  const drawn = heardSummary(view).drawn;
  if (places.read === "failed") return "Where the nodes are could not be read, so nothing is drawn. Nobody is said to share no position; the lists under the map are complete.";
  const cut = places.read === "partial" ? " The list of nodes was not read to its end, so some that have a position may be missing from the map." : "";
  if (!drawn) return `No link can be drawn: it takes a gateway and a named node that both share a position. What was heard is listed under the map.${cut}`;
  return `${drawn} ${drawn === 1 ? "link is" : "links are"} drawn: a gateway and a node named for a prefix, both sharing a position.${cut}`;
}

// ---- A node's reach ----------------------------------------------------------

export type AdvertReach = Window & { radiosAsked: number; totalNodes: number; truncated: boolean; nodes: { node: Ref; radios: number; adverts: number; hopsMin: number | null; lastHeardAt: string }[] };
export type ReachRow = { id: string; key: string; name: string; gateways: string; adverts: number; hops: string; lastHeardAt: string; placed: boolean;
  /** Why it is not on the map; "" when it is. */
  where: string };
/** Fewest hops in words. `null` is "no copy said", never 0, which is heard directly. */
export const fewestHops = (hops: number | null | undefined) => (hops === null || hops === undefined ? "not recorded" : hops === 0 ? "direct" : plural(hops, "hop"));
/** The nodes whose announcements were recorded, as the service orders them. A node the events list does not hold is listed and cannot be placed. */
export function reachRows(answer: AdvertReach, places: Placed): ReachRow[] {
  return answer.nodes.map((n) => ({
    id: n.node.id.toLowerCase(), key: nodeKey(n.node.id), name: nodeName(n.node.name, places, n.node.id), where: unplaced(places, n.node.id),
    gateways: answer.radiosAsked > 1 ? `${n.radios} of ${answer.radiosAsked} gateways` : plural(n.radios, "gateway"), adverts: n.adverts, hops: fewestHops(n.hopsMin), lastHeardAt: n.lastHeardAt, placed: !!where(places, n.node.id),
  }));
}
/** The hours the table and "Nodes announced" cover: the announcements answer has its own window, which the service may have shortened. */
export function advertWindowText(answer: Window): string {
  const text = windowText(answer);
  return /^(The service|No whole)/.test(text) ? `The table and “Nodes announced”: ${text}` : `The table and “Nodes announced” cover ${text}`;
}
/** Under "Nodes announced". */
export const announcedSub = (answer: Window) => (answer.windowShortened ? "nodes whose announcements a gateway recorded, over fewer hours than asked" : "nodes whose announcements a gateway recorded");
export function reachCount(answer: AdvertReach, known = true): string {
  const n = answer.nodes.length;
  if (!n) return known ? "No node's announcement is on record for these hours. That is what the gateways recorded, not proof that none was in reach." : "No node's announcement is in this answer. Whether a gateway was listening is not known, so that is not “none announced”.";
  return answer.truncated || answer.totalNodes > n ? `The ${plural(n, "node")} heard most, of ${answer.totalNodes.toLocaleString("en-US")} whose announcements were recorded.` : `${plural(n, "node")} had an announcement recorded.`;
}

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
  id: string; name: string; at?: Position;
  title: string; lines: string[];
  gateways: { id: string; name: string; at?: Position; adverts: number; hops: string; direct: boolean; lastHeardAt: string }[];
};
/**
 * One node's reach: which gateways recorded its announcements and through how
 * many repeaters. An empty answer is not "out of reach", and the gateways that
 * are not named are not said to be out of reach either.
 */
export function reachOfView(answer: ReachOf, places: Placed): ReachView {
  const id = answer.node.id.toLowerCase(), name = nodeName(answer.node.name, places, id), at = where(places, id);
  const gateways = answer.radios.map((r) => ({ id: r.radio.id.toLowerCase(), name: gatewayName(r.radio.name), at: where(places, r.radio.id), adverts: r.adverts, hops: hopsRange(r.hopsMin, r.hopsMedian, r.hopsMax), direct: r.hopsMin === 0, lastHeardAt: r.lastHeardAt }));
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
    if (others > 0) lines.push(`${plural(others, "other gateway")} ${others === 1 ? "has" : "have"} none on record. That can mean out of reach, not listening then, or an announcement that never came: the record does not say which.`);
  }
  lines.push("This is the node being heard. It says nothing of whether a gateway's own transmissions reach the node.");
  if (answer.advertsCapped && gateways.length) lines.push(capped);
  if (!at) lines.push(`Not on the map: it ${unplaced(places, id)}.`);
  else if (gateways.some((g) => !g.at)) lines.push("A gateway that cannot be placed is listed here and not drawn.");
  return { id, name, at, title, lines, gateways };
}

// ---- The map -----------------------------------------------------------------

type Feature = { type: "Feature"; geometry: { type: "Point"; coordinates: Position } | { type: "LineString"; coordinates: Position[] }; properties: Record<string, unknown> };
/**
 * What is drawn. Each gateway that shares a position, each named node it
 * hears that shares one, and a line between them: its width the node's share
 * of the gateway's packets, its colour the signal the copies arrived at.
 * Other nodes whose announcements were recorded are small points, there to
 * be chosen. With a node chosen, its reach is drawn over the rest (a line to
 * each gateway that recorded it, which is not the route the packets took)
 * and the direct links fade.
 */
export function mapFeatures(view: GatewayHears[], others: { id: string; name: string }[], places: Placed, reach?: ReachView): Feature[] {
  const busiest = Math.max(1, ...view.flatMap((g) => g.nodes.map((n) => n.packets)));
  const lines: Feature[] = [], points = new Map<string, Feature>();
  const dim = !!reach;
  for (const g of view) {
    if (!g.at) continue;
    points.set(g.id, { type: "Feature", geometry: { type: "Point", coordinates: g.at }, properties: { id: `gateway:${g.id}`, kind: "gateway", node: g.id, label: g.name, shortLabel: g.name.replace(/^SIERRA /, ""), description: `Gateway. ${plural(g.nodes.length, "named node")} heard directly.`, tone: "lake", radius: 8, z: 6, focus: true } });
    for (const n of g.nodes) {
      if (!n.at) continue;
      lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: [n.at, g.at] }, properties: {
        id: `hears:${g.id}:${n.id}`, kind: "hears", gateway: g.id, node: n.id, label: `${g.name} hears ${n.name}`, description: `${plural(n.packets, "packet")}${n.signal ? `, ${n.signal}` : ""}. The node is named by inference from a key prefix.`,
        tone: strengthTone[n.strength], weight: linkWeight(n.packets, busiest), opacity: dim ? 0.2 : 0.85, z: 3 } });
      if (!points.has(n.id)) points.set(n.id, { type: "Feature", geometry: { type: "Point", coordinates: n.at }, properties: { id: `node:${n.id}`, kind: "node", node: n.id, label: n.name, shortLabel: n.name.replace(/^SIERRA /, ""), description: "Heard directly by a gateway.", radius: 6, z: 5, focus: true } });
    }
  }
  for (const o of others) {
    const id = o.id.toLowerCase(), at = where(places, id);
    if (at && !points.has(id)) points.set(id, { type: "Feature", geometry: { type: "Point", coordinates: at }, properties: { id: `node:${id}`, kind: "node", node: id, label: o.name, description: "Its announcements were recorded.", tone: "muted", radius: 4, opacity: 0.8, z: 2 } });
  }
  if (reach?.at) {
    for (const g of reach.gateways) {
      if (!g.at) continue;
      lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: [reach.at, g.at] }, properties: {
        id: `reach:${g.id}:${reach.id}`, kind: "reach", gateway: g.id, node: reach.id, label: `${reach.name} is heard by ${g.name}`, description: `${g.hops}. The line is not the route its packets took.`,
        tone: "lupine", weight: 3, opacity: 0.9, z: 4, flow: false } });
      if (!points.has(g.id)) points.set(g.id, { type: "Feature", geometry: { type: "Point", coordinates: g.at }, properties: { id: `gateway:${g.id}`, kind: "gateway", node: g.id, label: g.name, shortLabel: g.name.replace(/^SIERRA /, ""), description: "Gateway.", tone: "lake", radius: 8, z: 6, focus: true } });
    }
    const had = points.get(reach.id);
    points.set(reach.id, { type: "Feature", geometry: { type: "Point", coordinates: reach.at }, properties: { ...(had?.properties ?? { id: `node:${reach.id}`, kind: "node", node: reach.id, label: reach.name }), shortLabel: reach.name.replace(/^SIERRA /, ""), tone: "lupine", radius: 8, opacity: 1, z: 7, focus: true, chosen: true } });
  }
  return [...lines, ...points.values()];
}

/** Said once on the page. */
export const ABOUT = "The repeaters each SIERRA gateway radio receives directly, and how far a node's announcements carry. Everything here is one way: what a gateway heard. It says nothing of what a gateway can reach.";
