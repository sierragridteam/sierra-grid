/**
 * Packets heard: what the page says about the broadcast packets SIERRA's
 * gateway radios recorded, and about one packet's way to each radio. Pure, so
 * every word is tested.
 *
 * The rules, which are the product's:
 * - A packet is its time, its kind and a short id. No content exists here and
 *   the sender is not known and never guessed (a radio check is the one kind
 *   whose sending radio the record names).
 * - A repeater on a path is the prefix the packet carries. It is named only
 *   when the API names it; otherwise it is "one of N nodes" with that prefix.
 * - A radio that was listening and has no copy did not hear it. A radio the
 *   record cannot speak for is unknown, never missed.
 * - With one radio listening, the hops say how the packet reached that radio,
 *   not how far it spread.
 * - A record that is not current, or a read that failed, concludes nothing.
 */
import { regionTimeZone } from "./time.ts";

export const PACKET_KINDS = ["ADVERT", "CHANNEL_TEXT", "CHANNEL_DATA", "RADIO_CHECK"] as const;
export type PacketKind = (typeof PACKET_KINDS)[number];
export const isPacketKind = (value: unknown): value is PacketKind => PACKET_KINDS.includes(value as PacketKind);
/** A packet's id as the API takes it: 16 hex characters. */
export const isPacketHash = (value: string) => /^[0-9a-f]{16}$/.test(value);

type KindWords = { label: string; plural: string; gloss: string };
const KIND_WORDS: Record<PacketKind, KindWords> = {
  ADVERT: { label: "Node announcement", plural: "node announcements", gloss: "A node telling the mesh its name, role and position. Nodes send these on a schedule, with nobody typing." },
  CHANNEL_TEXT: { label: "Channel message", plural: "channel messages", gloss: "A message someone sent to a shared channel. Its text is encrypted to the channel and is not stored." },
  CHANNEL_DATA: { label: "Channel data", plural: "channel data packets", gloss: "Data sent to a shared channel that is not text. Its content is not stored." },
  RADIO_CHECK: { label: "Radio check", plural: "radio checks", gloss: "A short test message SIERRA has one of its gateway radios send, to see which of the others receive it. The one kind whose sending radio is known." },
};
const OTHER_KIND: KindWords = { label: "Broadcast packet", plural: "packets", gloss: "A broadcast of a kind this page does not name." };
export const kindWords = (kind: string): KindWords => (isPacketKind(kind) ? KIND_WORDS[kind] : OTHER_KIND);

// ---- The API's shapes, as far as this module reads them --------------------

export type PacketNode = { id: string; name: string };
export type Packet = {
  hash: string; firstHeardAt: string; kind: string; route: string; receivers: number; maxHops: number | null; copiesCapped: boolean;
  check?: { sender: PacketNode | null; sentAt: string } | null;
};
export type Hop = { prefix: string; candidates: number; node: PacketNode | null };
export type Copy = { radio: PacketNode; heardAt: string; hops: number | null; path: Hop[]; snr: number; rssi: number; late: boolean; timesHeard: number };
export type Link = { from: Hop; to: Hop; copies: number; samePrefix: boolean; toReceiver: boolean };
export type PacketDetail = { packet: Packet; copies: Copy[]; notHeard: PacketNode[]; unknown: PacketNode[]; links: Link[] };
export type Delivery = {
  stream: { lastReceivedAt: string | null; rolledUpThrough: string | null };
  receivers: { id: string; name: string; lastHeardHour: string | null }[];
};

// ---- Words and times -------------------------------------------------------

const MIN = 60_000, HOUR = 60 * MIN;
const ms = (value: unknown) => (typeof value === "string" && value ? Date.parse(value) : NaN);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const list = (items: string[]) => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** "SIERRA Pinebrook Gtwy" stays whole: a reader looks for their own radio by its full name. */
const named = (node: PacketNode) => node.name || "A radio without a name";

const clock = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dayOf = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "short", month: "short", day: "numeric" });
const dated = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** A packet's time to the second, 24-hour Pacific: packets come seconds apart. */
export const packetClock = (at: string | number) => (Number.isFinite(+new Date(at)) ? clock.format(new Date(at)) : "time not recorded");
/** The day a packet was heard, as a heading in the list: "Thu, Dec 10". */
export const packetDay = (at: string | number) => (Number.isFinite(+new Date(at)) ? dayOf.format(new Date(at)) : "Day not recorded");
const dayAndMinute = (t: number) => `${dated.format(t)} PT`;

/** How many repeaters a packet came through, in words. `null` is a packet that was not flooded: it has no hops to count. */
export function hopsText(hops: number | null): string {
  if (hops === null || hops === undefined) return "Not repeated";
  return hops === 0 ? "Direct" : plural(hops, "hop");
}

// ---- Which radios are reporting -------------------------------------------

/** After this long without a stored record, the list may be missing its newest packets. */
export const STREAM_STALE_MS = 20 * MIN;
export type Read<T> = { state: "loading" } | { state: "failed" } | { state: "ready"; value: T };
export type Reporting = {
  /** `current`: records are arriving. `behind`: none for a while. `silent`: none in the days the record covers. `unknown`: not read. */
  state: "loading" | "unknown" | "current" | "behind" | "silent";
  /** Radios with the newest whole hour on record. */
  radios: { id: string; name: string }[];
  /** Listed radios that reported before and have no recent hour. */
  quiet: { id: string; name: string; lastHour: number }[];
  /** The headline figure and the line under it. */
  value: string; sub: string;
  /** Said above the list when its newest end cannot be trusted. Empty otherwise. */
  warning: string;
};
/**
 * Which gateway radios are sending what they hear. A radio is reporting when
 * it has the newest whole hour the hourly figures cover, or the one before
 * (the hour in progress is never in them). One that started within the last
 * hour or two is therefore not counted yet; the packet rows carry their own
 * count of radios, which is never lowered to this one.
 */
export function reporting(read: Read<Delivery>, now: number): Reporting {
  if (read.state === "loading") return { state: "loading", radios: [], quiet: [], value: "…", sub: "Reading which radios are reporting", warning: "" };
  if (read.state === "failed") return { state: "unknown", radios: [], quiet: [], value: "Not known", sub: "Which radios are reporting could not be read", warning: "" };
  const { stream, receivers } = read.value;
  const through = ms(stream.rolledUpThrough), last = ms(stream.lastReceivedAt);
  const heard = receivers.map((r) => ({ id: r.id, name: r.name, lastHour: ms(r.lastHeardHour) }));
  const radios = heard.filter((r) => Number.isFinite(through) && r.lastHour >= through - 2 * HOUR);
  const quiet = heard.filter((r) => !radios.includes(r) && Number.isFinite(r.lastHour));
  const names = list(radios.map(named));
  const quietText = quiet.length ? `${plural(quiet.length, "other radio")} last reported ${list(quiet.map((r) => dayAndMinute(r.lastHour)))}` : "";
  if (!Number.isFinite(last))
    return { state: "silent", radios: [], quiet, value: "None", sub: "No gateway radio has sent a record in the days the record covers",
      warning: "No gateway radio is sending what it hears, or reporting is switched off. A packet missing from this list was not recorded; that does not mean it was not sent." };
  if (now - last > STREAM_STALE_MS)
    return { state: "behind", radios, quiet, value: radios.length ? String(radios.length) : "None lately",
      sub: `Last record received ${dayAndMinute(last)}`,
      warning: `No gateway radio has sent a record since ${dayAndMinute(last)}. Packets sent after that are not in this list; that does not mean the mesh was quiet.` };
  return { state: "current", radios, quiet, value: String(radios.length || "—"),
    sub: [radios.length ? names : "A record arrived, but no radio has a whole hour on record yet", quietText].filter(Boolean).join(" · "), warning: "" };
}

// ---- The list --------------------------------------------------------------

/** One packet in the list is its hash and when it was first heard: a hash heard again later is another packet. */
export const packetKey = (p: { hash: string; firstHeardAt: string }) => `${p.hash}@${p.firstHeardAt}`;
export type PacketRow = { key: string; hash: string; at: string; time: string; day: string; kind: string; hops: string; heard: string };
/**
 * A row: time, kind, the most hops any recorded copy took, and how many
 * radios recorded it. `of` is how many radios are reporting now; it is given
 * only for a packet recent enough for that number to be about it, and it is
 * never smaller than the radios that did record the packet.
 */
export function packetRow(p: Packet, of?: number): PacketRow {
  const time = packetClock(p.firstHeardAt), words = kindWords(p.kind), hops = hopsText(p.maxHops);
  const total = of === undefined ? undefined : Math.max(of, p.receivers);
  const heard = total !== undefined && total > 1 ? `${p.receivers} of ${total} radios` : plural(p.receivers, "radio");
  return { key: packetKey(p), hash: p.hash, at: p.firstHeardAt, time, day: packetDay(p.firstHeardAt), kind: words.label, hops, heard };
}
/** The "heard by" column earns its place only when radios can differ: several reporting, or a packet several recorded. */
export const showHeardBy = (packets: Packet[], reportingNow: number) => reportingNow > 1 || packets.some((p) => p.receivers > 1);
/**
 * How many radios a row's count is out of. The number reporting now is about
 * recent packets only: for one from before `recentFrom` it is not known how
 * many were listening, and the row gives the count alone.
 */
export const outOf = (p: Packet, reportingNow: number, recentFrom: number): number | undefined =>
  reportingNow > 1 && ms(p.firstHeardAt) >= recentFrom ? reportingNow : undefined;

/** The middle and the range of the hops the listed packets took; nothing when none was flooded. */
export function hopSpread(packets: Packet[]): { median: number; min: number; max: number; count: number } | undefined {
  const hops = packets.map((p) => p.maxHops).filter((h): h is number => typeof h === "number").sort((a, b) => a - b);
  if (!hops.length) return undefined;
  const mid = hops.length >> 1;
  return { median: hops.length % 2 ? hops[mid] : Math.round((hops[mid - 1] + hops[mid]) / 2), min: hops[0], max: hops.at(-1)!, count: hops.length };
}

export type ListState = { loading: boolean; failed: boolean; packets: Packet[]; more: boolean; kind: PacketKind | ""; keptSince: string | null; stream: Reporting["state"] };
/** The line above the list: how many are shown and whether older ones remain. */
export function listCount(s: ListState): string {
  if (s.failed && !s.packets.length) return "The packet record could not be read.";
  if (s.loading && !s.packets.length) return "Reading the packet record…";
  const what = s.kind ? kindWords(s.kind).plural : "packets";
  if (!s.packets.length) return s.more ? `No ${what} in the part of the record read so far.` : `No ${what} listed.`;
  const n = s.packets.length.toLocaleString("en-US");
  const kept = ms(s.keptSince);
  const back = Number.isFinite(kept) ? `the record goes back to ${dayAndMinute(kept)}` : "the record goes back about 7 days";
  const one = s.packets.length === 1, single = what.replace(/s$/, "");
  return s.more ? `The ${one ? `newest ${single}` : `${n} newest ${what}`}; ${back}` : `${n} ${one ? single : what}: all on record (${back})`;
}
/**
 * What an empty list means. Never "the mesh was quiet" unless records were
 * arriving: an empty list under a record that is behind or unread says nothing.
 */
export function listEmpty(s: ListState): { title: string; text: string } {
  const what = s.kind ? kindWords(s.kind).plural : "packets";
  const since = Number.isFinite(ms(s.keptSince)) ? ` since ${dayAndMinute(ms(s.keptSince))}` : " in the last 24 hours";
  if (s.stream !== "current")
    return { title: `No ${what} listed`, text: "The record is not current or could not be checked, so an empty list here does not mean nothing was sent." };
  if (s.kind === "RADIO_CHECK")
    return { title: "No radio checks on record", text: `None was recorded${since}. A radio check is a short test message a SIERRA gateway radio sends; there are none to list until SIERRA turns them on.` };
  return { title: `No ${what} on record`, text: `The gateway radios recorded none${since}. That is what they heard, not everything that was sent.` };
}
// ---- One packet ------------------------------------------------------------

export type Step =
  | { role: "sender"; label: string; note: string; known: boolean }
  | { role: "repeater"; n: number; label: string; note: string; named: boolean }
  | { role: "receiver"; label: string; note: string };
/** What a repeater on a path can be called: the API's name for it, or its prefix and how many nodes share it. */
export function hopWords(hop: Hop): { label: string; note: string; named: boolean; text: string } {
  const prefix = hop.prefix || "??";
  if (hop.node && hop.candidates <= 1) return { label: hop.node.name, note: `prefix ${prefix}`, named: true, text: `${hop.node.name} (by its prefix ${prefix})` };
  if (hop.candidates > 1) return { label: prefix, note: `1 of ${hop.candidates}`, named: false, text: `one of ${hop.candidates} nodes with prefix ${prefix}` };
  if (hop.candidates === 1) return { label: prefix, note: "1 known", named: false, text: `a repeater with prefix ${prefix} (one known node carries it, but a prefix this short does not name it)` };
  return { label: prefix, note: "not known", named: false, text: `a repeater with prefix ${prefix} that matches no node on record` };
}
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : String(n));
/** Signal of the copy as the radio received it: the last hop only, never the whole path. */
export const signalText = (copy: Pick<Copy, "snr" | "rssi">) =>
  [Number.isFinite(copy.snr) ? `SNR ${signed(Math.round(copy.snr * 10) / 10)} dB` : "", Number.isFinite(copy.rssi) ? `RSSI ${signed(copy.rssi)} dBm` : ""].filter(Boolean).join(" · ");

export type CopyView = {
  radio: PacketNode; heard: string; hops: string; signal: string;
  /** Sender, each repeater in order, then the radio. */
  steps: Step[];
  /** The path as one sentence, for a reader who cannot see the chain. */
  sentence: string;
  /** Late arrival, repeats. */
  notes: string[];
};
export function copyView(copy: Copy, packet: Packet): CopyView {
  const sender = packet.kind === "RADIO_CHECK" && packet.check?.sender ? packet.check.sender : null;
  const first: Step = sender ? { role: "sender", label: sender.name, note: "sent it", known: true } : { role: "sender", label: "Sender", note: "not known", known: false };
  const hops = copy.path.map((hop, i): Step => { const w = hopWords(hop); return { role: "repeater", n: i + 1, label: w.label, note: w.note, named: w.named }; });
  const signal = signalText(copy), radio = named(copy.radio);
  const steps: Step[] = [first, ...hops, { role: "receiver", label: radio, note: "heard it" }];
  const from = sender ? `Sent by ${sender.name}` : "From a sender that is not known";
  const sentence = copy.hops === null ? `${from}, heard by ${radio} without being repeated.`
    : copy.path.length === 0 ? `${from}, heard by ${radio} directly, with no repeater between.`
    : `${from}, through ${plural(copy.path.length, "repeater")} (${copy.path.map((h) => hopWords(h).text).join(", then ")}), to ${radio}.`;
  const notes: string[] = [];
  const gap = ms(copy.heardAt) - ms(packet.firstHeardAt);
  if (copy.late) notes.push(`Arrived late: ${Number.isFinite(gap) ? `${Math.round(gap / 1000)} seconds` : "more than a minute"} after the first radio heard it. Late still counts as received.`);
  if (copy.timesHeard > 1) notes.push(`This radio recorded the packet ${copy.timesHeard} times, as repeaters around it passed it on. The path shown is its first copy's.`);
  return { radio: copy.radio, heard: `${packetClock(copy.heardAt)} PT`, hops: copy.hops === null ? "Not repeated (it was not flooded)" : copy.hops === 0 ? "None: heard straight from the sender" : plural(copy.hops, "hop"), signal, steps, sentence, notes };
}

export type PacketAnswer = {
  /** The headline: how far it is known to have gone. */
  title: string;
  /** What that does and does not mean. */
  lines: string[];
};
/**
 * How far the packet went, as far as the record can say. With one radio
 * listening that is the way to that radio and nothing about coverage; with
 * several, who heard it and who was listening and did not.
 */
export function packetAnswer(d: PacketDetail): PacketAnswer {
  const { packet, copies, notHeard, unknown } = d;
  const lines: string[] = [];
  const counted = copies.map((c) => c.hops).filter((h): h is number => typeof h === "number");
  const least = Math.min(...counted), most = Math.max(...counted);
  let title: string;
  if (!copies.length) title = "No radio's record of this packet is listed";
  else if (copies.length === 1) {
    const c = copies[0], radio = named(c.radio);
    title = c.hops === null ? `${radio} heard it without it being repeated`
      : c.hops === 0 ? `${radio} heard it directly, with no repeater between`
      : `It reached ${radio} after ${plural(c.hops, "hop")}`;
  } else {
    title = `${copies.length} radios heard it` + (!counted.length ? "" : least === most ? `, each after ${plural(most, "hop")}` : `, after ${least} to ${plural(most, "hop")}`);
  }
  const listening = copies.length + notHeard.length;
  if (notHeard.length) lines.push(`${plural(notHeard.length, "radio")} ${notHeard.length === 1 ? "was" : "were"} listening and did not hear it: ${list(notHeard.map(named))}.`);
  if (listening <= 1 && copies.length)
    lines.push("One gateway radio was listening, so this is the way the packet came to that radio. It says nothing about where else the packet was or was not received.");
  else if (copies.length && !notHeard.length) lines.push(`Every one of the ${listening} radios listening at the time heard it.`);
  if (unknown.length) lines.push(`${plural(unknown.length, "radio")} cannot be spoken for (not listening then, or with a gap in ${unknown.length === 1 ? "its" : "their"} record): ${list(unknown.map(named))}. That is unknown, not missed.`);
  if (typeof packet.maxHops === "number" && counted.length && packet.maxHops > most)
    lines.push(`A later copy of the same packet came by a longer way: ${plural(packet.maxHops, "hop")}. The hops above are each radio's first copy.`);
  if (packet.copiesCapped) lines.push("This packet was recorded more times than one answer reads, so the copies here are its newest only.");
  return { title, lines };
}

/** The title of an open packet: its kind and when it was first heard. */
export const packetTitle = (p: Packet) => `${kindWords(p.kind).label}, first heard ${packetClock(p.firstHeardAt)} PT`;

export type LastHop = { radio: string; from: { text: string; copies: number }[] };
/**
 * Which repeaters each radio received the packet from: the last hop of every
 * copy it recorded. This is the one place the record shows a radio link
 * directly, repeater to gateway.
 */
export function lastHops(d: PacketDetail): LastHop[] {
  const byRadio = new Map<string, LastHop>();
  for (const link of d.links) {
    if (!link.toReceiver) continue;
    const id = link.to.node?.id ?? "", radio = link.to.node ? named(link.to.node) : "A radio";
    const entry = byRadio.get(id) ?? { radio, from: [] };
    entry.from.push({ text: hopWords(link.from).text, copies: link.copies });
    byRadio.set(id, entry);
  }
  return [...byRadio.values()];
}
export type LinkRow = { from: string; to: string; copies: number; note: string };
/** Every hop the recorded copies show, in the API's order (most seen first). */
export function linkRows(d: PacketDetail): LinkRow[] {
  const end = (hop: Hop) => { const w = hopWords(hop); return w.named ? w.label : `${w.label} (${w.note})`; };
  return d.links.map((link) => ({
    from: end(link.from),
    to: link.toReceiver ? (link.to.node ? named(link.to.node) : "The receiving radio") : end(link.to),
    copies: link.copies,
    note: link.samePrefix ? "Two repeaters that share this prefix, one after the other: they cannot be told apart" : link.toReceiver ? "Last hop, into the gateway radio" : "",
  }));
}
/**
 * What the radios' paths have in common, when several heard the packet: how
 * many repeater prefixes at the start of every path are the same. The same
 * prefix is not proof of the same repeater, so it is said as prefixes.
 */
export function sharedStart(d: PacketDetail): string {
  const paths = d.copies.filter((c) => c.hops !== null).map((c) => c.path.map((h) => h.prefix));
  if (paths.length < 2) return "";
  let n = 0;
  while (paths.every((p) => p.length > n && p[n] === paths[0][n])) n++;
  const all = paths.length === 2 ? "Both paths" : `All ${paths.length} paths`;
  if (paths.some((p) => !p.length)) return "At least one radio heard it straight from the sender, so the paths share no repeater.";
  if (!n) return `${all} start at different repeater prefixes: the packet left its sender by more than one way.`;
  return `${all} start with the same ${plural(n, "repeater prefix", "repeater prefixes")} (${paths[0].slice(0, n).join(", ")})${paths.every((p) => p.length === n) ? ": by the prefixes, the same way throughout" : ", then part"}.`;
}

/** Why a packet could not be shown. A 404 is an ordinary answer here: the record is short and some packets are never listed. */
export function packetFailure(error: unknown): { title: string; text: string; missing: boolean } {
  const status = typeof error === "object" && error !== null && "status" in error ? Number((error as { status: unknown }).status) : 0;
  if (status === 404 || status === 400)
    return { missing: true, title: "This packet is not on record",
      text: "The record is kept about 7 days, so a link to an older packet stops working. A packet addressed to one node (a direct message, a reply) is never shown here either, and the two cases get the same answer." };
  return { missing: false, title: "This packet could not be read", text: "The service did not answer. Nothing here says the packet was or was not heard; try again shortly." };
}

/** Said once on the page: what a row is, and what is deliberately absent. */
export const ABOUT = {
  what: "Each row is one broadcast as a SIERRA gateway radio received it: when, what kind, and the chain of repeaters it came through.",
  not: "Not its text and not who sent it: Grid holds neither, and never guesses a sender. Messages addressed to one node (direct messages and their replies) are not listed at all.",
} as const;
