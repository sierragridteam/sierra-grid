/**
 * Packets heard: what the page says about the broadcast packets SIERRA's
 * gateway radios recorded, and about one packet's way to each radio. Pure, so
 * every word is tested.
 *
 * The rules, which are the product's:
 * - A packet is its time, its kind and a short id. The one content held is the
 *   text of a message on a public channel the Grid publishes, with the name
 *   its sender typed (`mesh-messages.ts`). A sender is never guessed: a radio
 *   check names its sending radio, and an announcement names its own node.
 * - A repeater on a path is the prefix the packet carries. It is named only
 *   when the API names it; otherwise it is "one of N nodes" with that prefix.
 * - A radio that was listening and has no copy did not hear it. A radio the
 *   record cannot speak for is unknown, never missed.
 * - With one radio listening, the hops say how the packet reached that radio,
 *   not how far it spread.
 * - A record that is not current, or a read that failed, concludes nothing.
 * - A caveat is a short label on the thing it is about ("Not listening",
 *   "1 of 4", "Unverified"). Sentences are said once, in `ABOUT_DATA`, which
 *   the page keeps folded.
 */
import { regionTimeZone } from "./time.ts";
// Both modules use functions of the other only when called, never while loading.
import { nameText } from "./mesh-messages.ts";

export const PACKET_KINDS = ["ADVERT", "CHANNEL_TEXT", "CHANNEL_DATA", "RADIO_CHECK"] as const;
export type PacketKind = (typeof PACKET_KINDS)[number];
export const isPacketKind = (value: unknown): value is PacketKind => PACKET_KINDS.includes(value as PacketKind);
/** A packet's id as the API takes it: 16 hex characters. */
export const isPacketHash = (value: string) => /^[0-9a-f]{16}$/.test(value);

/** `plural` is for a sentence ("no channel messages"), `filter` for the kind's entry in the filter. Written out: "Channel datas" is not a word. */
type KindWords = { label: string; plural: string; filter: string; gloss: string };
const SINGULAR: Record<string, string> = { "node announcements": "node announcement", "channel messages": "channel message", "channel data packets": "channel data packet", "radio checks": "radio check", packets: "packet" };
const KIND_WORDS: Record<PacketKind, KindWords> = {
  ADVERT: { label: "Node announcement", plural: "node announcements", filter: "Node announcements", gloss: "A node telling the mesh its name, role and position. Nodes send these on a schedule, with nobody typing." },
  CHANNEL_TEXT: { label: "Channel message", plural: "channel messages", filter: "Channel messages", gloss: "A message someone sent to a shared channel. Its text is shown only for the public channels the Grid publishes; any other channel's is not held." },
  CHANNEL_DATA: { label: "Channel data", plural: "channel data packets", filter: "Channel data", gloss: "Data sent to a shared channel that is not text. Its content is not stored." },
  RADIO_CHECK: { label: "Radio check", plural: "radio checks", filter: "Radio checks", gloss: "A short test message SIERRA has one of its gateway radios send, to see which of the others receive it. The one kind whose sending radio is known." },
};
const OTHER_KIND: KindWords = { label: "Broadcast packet", plural: "packets", filter: "Other broadcasts", gloss: "A broadcast of a kind this page does not name." };
export const kindWords = (kind: string): KindWords => (isPacketKind(kind) ? KIND_WORDS[kind] : OTHER_KIND);

// ---- The API's shapes, as far as this module reads them --------------------

export type PacketNode = { id: string; name: string };
export type Packet = {
  hash: string; firstHeardAt: string; kind: string; route: string; receivers: number; maxHops: number | null; copiesCapped: boolean;
  check?: { sender: PacketNode | null; sentAt: string } | null;
  /** The hops of the earliest copy; `null` when it was not flooded. */
  firstHops?: number | null;
  /** The node an announcement names, when the Grid serves that node. */
  sender?: PacketNode | null;
  /** The text of a message on a public channel; `null` for every other packet. Worded in `mesh-messages.ts`. */
  message?: { channel: string; text: string; senderName: string; sentAt: string; corroboratedBy: number } | null;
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
/**
 * A radio's name as this page shows it. It is the service's and still a string
 * from outside: one line, bounded, with what draws nothing or overrides the
 * direction of the line taken out (`nameText`). "SIERRA Pinebrook Gtwy" stays whole.
 */
export const named = (node: { name?: string | null }) => nameText(node.name) || "A radio without a name";
/** A key prefix is hex from the service; it is bounded all the same. */
const prefixText = (value: unknown) => nameText(value, 16) || "??";

const clock = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dayOf = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "short", month: "short", day: "numeric" });
const dated = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** A packet's time to the second, 24-hour Pacific: packets come seconds apart. */
export const packetClock = (at: string | number) => (Number.isFinite(+new Date(at)) ? clock.format(new Date(at)) : "time not recorded");
/** The day a packet was heard, as a heading in the list: "Thu, Dec 10". */
export const packetDay = (at: string | number) => (Number.isFinite(+new Date(at)) ? dayOf.format(new Date(at)) : "Day not recorded");
export const dayAndMinute = (t: number) => `${dated.format(t)} PT`;

/** How many repeaters a packet came through, in words. `null` is a packet that was not flooded: it has no hops to count. */
export function hopsText(hops: number | null): string {
  if (hops === null || hops === undefined) return "Not repeated";
  return hops === 0 ? "Direct" : plural(hops, "hop");
}

/**
 * The list's figure. The list knows only the most hops any recorded copy of a
 * packet took (`maxHops`), which can be more than the first copy's that the
 * open packet leads with. So a row says "up to", and never a plain count the
 * open packet could contradict.
 */
export function mostHopsText(maxHops: number | null): { short: string; full: string } {
  if (maxHops === null || maxHops === undefined) return { short: "Not repeated", full: "not repeated" };
  if (maxHops === 0) return { short: "Direct", full: "heard directly" };
  return { short: `up to ${maxHops}`, full: `up to ${plural(maxHops, "hop")}` };
}

// ---- Which radios are reporting -------------------------------------------

/** After this long without a stored record, the list may be missing its newest packets. */
export const STREAM_STALE_MS = 20 * MIN;
export type Read<T> = { state: "loading" } | { state: "failed" } | { state: "ready"; value: T };
export type Reporting = {
  /** `current`: records are arriving. `behind`: none for a while. `silent`: none in the days the record covers. `unknown`: not read. */
  state: "loading" | "unknown" | "current" | "behind" | "silent";
  /** Radios with the newest whole hour on record. Empty unless records are arriving: a count from before the record fell behind is not a fact about now. */
  radios: { id: string; name: string }[];
  /** Listed radios that reported before and have no recent hour. */
  quiet: { id: string; name: string; lastHour: number }[];
  /** The headline figure and the line under it. */
  value: string; sub: string;
  /** The same in one line, where there is no room for tiles. */
  line: string;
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
  if (read.state === "loading") return { state: "loading", radios: [], quiet: [], value: "…", sub: "Reading which radios are reporting", line: "Reading which gateway radios are reporting…", warning: "" };
  if (read.state === "failed") return { state: "unknown", radios: [], quiet: [], value: "Not known", sub: "Which radios are reporting could not be read", line: "Which gateway radios are reporting could not be read.", warning: "" };
  const { stream, receivers } = read.value;
  const through = ms(stream.rolledUpThrough), last = ms(stream.lastReceivedAt);
  const heard = receivers.map((r) => ({ id: r.id, name: r.name, lastHour: ms(r.lastHeardHour) }));
  const radios = heard.filter((r) => Number.isFinite(through) && r.lastHour >= through - 2 * HOUR);
  const quiet = heard.filter((r) => !radios.includes(r) && Number.isFinite(r.lastHour));
  const names = list(radios.map(named));
  const quietText = quiet.length ? `${plural(quiet.length, "other radio")} last reported ${list(quiet.map((r) => dayAndMinute(r.lastHour)))}` : "";
  if (!Number.isFinite(last))
    return { state: "silent", radios: [], quiet, value: "None", sub: "No record arriving", line: "No gateway radio is reporting.",
      warning: "No gateway radio is sending a record: recent packets are not listed." };
  if (now - last > STREAM_STALE_MS)
    return { state: "behind", radios: [], quiet, value: "Not known",
      sub: "Record not current", line: "Which gateway radios are reporting is not known.",
      warning: `No gateway record since ${dayAndMinute(last)}: later packets are not listed.` };
  return { state: "current", radios, quiet, value: String(radios.length || "—"),
    sub: [radios.length ? names : "A record arrived, but no radio has a whole hour on record yet", quietText].filter(Boolean).join(" · "),
    line: radios.length ? `${plural(radios.length, "gateway radio")} reporting: ${names}.` : "A record arrived, but no radio has a whole hour on record yet.", warning: "" };
}

/**
 * The same on a page that stays open and reads this now and then. Whether the
 * stream had stopped is judged when it was read: our own read growing old is
 * not the stream stopping. Once the read is too old to speak of now, it is
 * unknown.
 */
export const reportingAsRead = (value: Delivery, readAt: number, now: number): Reporting =>
  now - readAt > STREAM_STALE_MS ? reporting({ state: "failed" }, now) : reporting({ state: "ready", value }, readAt);

// ---- The list --------------------------------------------------------------

/** One packet in the list is its hash and when it was first heard: a hash heard again later is another packet. */
export const packetKey = (p: { hash: string; firstHeardAt: string }) => `${p.hash}@${p.firstHeardAt}`;

export type ListState = {
  loading: boolean; failed: boolean; packets: Packet[];
  /** The service has older packets in the window that were not read. */
  more: boolean;
  kind: PacketKind | "";
  /**
   * Where the window that was read starts, as the service answered it (`from`):
   * the page asks for more than the record keeps, and the service moves the
   * start up to where the record begins. Every "all" and "none" below is about
   * this window and no other; without it nothing is said to be complete.
   */
  from: string | null;
  stream: Reporting["state"];
};
const whatOf = (s: ListState) => (s.kind ? kindWords(s.kind).plural : "packets");
const sinceOf = (s: ListState) => (Number.isFinite(ms(s.from)) ? `since ${dayAndMinute(ms(s.from))}` : "");
/** The line above the list: how many are shown, and whether that is all of the window read. */
export function listCount(s: ListState): string {
  if (s.failed && !s.packets.length) return "The packet record could not be read.";
  if (s.loading && !s.packets.length) return "Reading the packet record…";
  const what = whatOf(s), since = sinceOf(s);
  if (!s.packets.length) return s.more ? `No ${what} in the part of the record read so far; older packets have not been read.` : `No ${what} listed.`;
  const n = s.packets.length.toLocaleString("en-US"), one = s.packets.length === 1, single = SINGULAR[what] ?? what;
  if (s.more) return `The ${one ? `newest ${single}` : `${n} newest ${what}`}${since ? `; the record goes back to ${dayAndMinute(ms(s.from))}` : ""}`;
  return since ? `${n} ${one ? single : what}: every one recorded ${since}` : `${n} ${one ? single : what}`;
}
/** Under the last row once nothing older remains in the window read. Empty when that is not known. */
export function listEnd(s: ListState): string {
  if (s.more || !s.packets.length) return "";
  const since = sinceOf(s);
  return since ? `Every ${SINGULAR[whatOf(s)] ?? "packet"} recorded ${since}.` : "";
}
/**
 * What an empty list means. "None" is said only of a window that was read to
 * its end while records were arriving. While older packets are unread it is
 * "none so far"; while the record's state is being read, behind or unknown,
 * an empty list says nothing.
 */
export function listEmpty(s: ListState): { title: string; text: string } {
  const what = whatOf(s), since = sinceOf(s);
  if (s.more)
    return { title: `No ${what} found so far`, text: "Older packets have not been read, so this is not “none on record”." };
  if (s.stream === "loading") return { title: `No ${what} listed`, text: "Checking whether the gateway radios' record is current…" };
  if (s.stream === "unknown")
    return { title: `No ${what} listed`, text: "Whether the record is current could not be checked: not “none sent”." };
  if (s.stream !== "current")
    return { title: `No ${what} listed`, text: "The record is not current: not “none sent”." };
  if (!since) return { title: `No ${what} listed`, text: "The period read is not known, so nothing is concluded." };
  if (s.kind === "RADIO_CHECK")
    return { title: "No radio checks on record", text: `None recorded ${since}. SIERRA has not turned them on.` };
  return { title: `No ${what} on record`, text: `None recorded ${since}.` };
}

/**
 * The list of a period a chart's cell opened (or an old link names). "None" is
 * said only where every hour of it was listened to and is still on record.
 * `hours`: the week's hours and whether each has a record; undefined when the
 * week was not read. `from` is where the window read starts, as answered: the
 * service moves it up to where its record begins.
 */
export type PeriodState = { from: number; to: number; answeredFrom: string | null; loading: boolean; failed: boolean; count: number; more: boolean; kind: PacketKind | ""; hours?: { at: number; heard: boolean; off: boolean }[]; weekState: "loading" | "failed" | "ready" };
export function periodList(s: PeriodState): { lead: string; line: string; empty: { title: string; text: string } } {
  const none = { title: "", text: "" }, what = s.kind ? kindWords(s.kind).plural : "packets", single = SINGULAR[what] ?? what;
  if (s.failed && !s.count) return { lead: "", line: "The packet record could not be read.", empty: none };
  if (s.loading && !s.count) return { lead: "", line: "Reading the packet record…", empty: none };
  const start = ms(s.answeredFrom), cut = Number.isFinite(start) && start > s.from;
  const since = cut && start < s.to ? `On record from ${dayAndMinute(start)}` : "";
  if (s.count) {
    const n = s.count.toLocaleString("en-US");
    return { lead: `${s.more ? "More than " : ""}${n} ${s.count === 1 ? single : what}`, line: [s.more ? `The ${n} newest of this period` : "", since].filter(Boolean).join(" · "), empty: none };
  }
  if (s.more) return { lead: "", line: "", empty: { title: `No ${what} found so far`, text: "Older packets in this period have not been read." } };
  if (cut && start >= s.to) return { lead: "No longer on record", line: "", empty: { title: "No longer on record", text: `The packet record starts ${dayAndMinute(start)}.` } };
  const unknown = (text: string) => ({ lead: "", line: since, empty: { title: `No ${what} listed`, text } });
  if (s.weekState === "loading") return unknown("Checking whether a gateway was listening…");
  if (s.weekState === "failed" || !s.hours) return unknown("Whether a gateway was listening could not be read: not “none sent”.");
  const inside = s.hours.filter((h) => h.at + HOUR > s.from && h.at < s.to), whole = inside.length >= Math.ceil(s.to / HOUR) - Math.floor(s.from / HOUR);
  if (whole && inside.every((h) => h.off)) return { lead: "No gateway was listening", line: "", empty: { title: "Not listening", text: "No gateway radio has a record of these hours, so what was sent is not known." } };
  if (!whole || cut) return unknown("Whether a gateway was listening for all of this period is not known.");
  if (!inside.every((h) => h.heard)) return unknown("None were recorded in the hours a gateway was listening.");
  return { lead: `No ${what}`, line: "", empty: { title: `No ${what} on record`, text: "None were recorded in this period." } };
}

// ---- One packet ------------------------------------------------------------

/**
 * What a repeater on a path can be called: the API's name for it, or the
 * prefix the packet carries with a short label of why it is not a name
 * ("1 of 4": four nodes share it; "1 known": one node has it, but a prefix
 * this short names nobody; "Unknown": no node on record has it).
 */
export function hopWords(hop: Hop): { label: string; chip: string; named: boolean; id?: string } {
  const prefix = prefixText(hop.prefix);
  if (hop.node && hop.candidates <= 1) return { label: nameText(hop.node.name) || prefix, chip: "", named: true, id: hop.node.id };
  if (hop.candidates > 1) return { label: prefix, chip: `1 of ${hop.candidates}`, named: false };
  return { label: prefix, chip: hop.candidates === 1 ? "1 known" : "Unknown", named: false };
}
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : String(n));
/** Signal of the copy as the radio received it: the last hop only, never the whole path. */
export const signalText = (copy: Pick<Copy, "snr" | "rssi">) =>
  [Number.isFinite(copy.snr) ? `SNR ${signed(Math.round(copy.snr * 10) / 10)} dB` : "", Number.isFinite(copy.rssi) ? `RSSI ${signed(copy.rssi)} dBm` : ""].filter(Boolean).join(" · ");

/** The longest a packet's title runs before it is cut; the whole text is then in the packet's details. */
export const TITLE_MAX = 140;
/**
 * A packet's title: what it says when it is a public message (`text`, already
 * made safe by `mesh-messages.ts`), else what it is and, when the record is
 * certain of it, whose: an announcement names its own node, a radio check its
 * sending radio. `cut` says the title is not the whole text.
 */
export function packetTitle(p: Packet, text = ""): { title: string; cut: boolean } {
  if (text) {
    const line = text.split("\n")[0], chars = [...line];
    const cut = chars.length > TITLE_MAX || line !== text;
    return { title: chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX).join("").trimEnd()}…` : cut ? `${line}…` : line, cut };
  }
  const announcer = p.kind === "ADVERT" ? nameText(p.sender?.name) : "", checker = p.kind === "RADIO_CHECK" ? nameText(p.check?.sender?.name) : "";
  if (announcer) return { title: `Announcement from ${announcer}`, cut: false };
  if (checker) return { title: `Radio check from ${checker}`, cut: false };
  return { title: kindWords(p.kind).label, cut: false };
}

/** The headline result: which gateways the packet reached, and what cannot be said, as short labels. */
export type Reach = { value: string; sub: string; chips: string[] };
export function packetReach(d: PacketDetail): Reach {
  const { copies, notHeard, unknown, packet } = d;
  const chips = [unknown.length ? `${unknown.length} not listening` : "", packet.copiesCapped ? "Newest copies only" : ""].filter(Boolean);
  // No copy listed says nothing of where the packet went.
  if (!copies.length) return { value: "Not known", sub: "No copy listed", chips };
  const counted = copies.map((c) => c.hops).filter((h): h is number => typeof h === "number");
  const least = Math.min(...counted), most = Math.max(...counted);
  const hops = !counted.length ? "Not repeated" : least === most ? hopsText(most) : `${least} to ${plural(most, "hop")}`;
  const listening = copies.length + notHeard.length;
  // Under a cap only the newest copies were read: who else has one is not known, so there is no "of N".
  if (packet.copiesCapped) return { value: copies.length === 1 ? named(copies[0].radio) : plural(copies.length, "gateway"), sub: hops, chips };
  if (listening === 1) return { value: named(copies[0].radio), sub: hops, chips };
  return { value: `${copies.length} of ${listening} gateways`, sub: hops, chips };
}

/** One gateway's line in the open packet: what it recorded, or the short label of why there is nothing. */
export type GatewayRow = {
  id: string; name: string;
  /** `heard`: it has a copy. `none`: listening, and no copy. `off`: not listening or a gap in its record, so unknown. */
  state: "heard" | "none" | "off";
  status: string; tone: "ok" | "elevated" | "muted";
  /** `copies` is a label only when the gateway recorded the packet more than once ("3 copies"). */
  hops: string; heard: string; signal: string; copies: string;
  lastHop?: { label: string; chip: string; id?: string };
};
export function gatewayRows(d: PacketDetail): GatewayRow[] {
  const blank = { hops: "", heard: "", signal: "", copies: "" };
  return [
    ...d.copies.map((c): GatewayRow => {
      const last = c.path.at(-1), w = last ? hopWords(last) : undefined;
      return { id: c.radio.id, name: named(c.radio), state: "heard", status: c.late ? "Heard late" : "Heard", tone: "ok",
        hops: c.hops === null || c.hops === undefined ? "Not repeated" : c.hops === 0 ? "Direct" : String(c.hops), heard: packetClock(c.heardAt), signal: signalShort(c), copies: c.timesHeard > 1 ? `${c.timesHeard} copies` : "",
        lastHop: w ? { label: w.label, chip: w.chip, id: w.id } : undefined };
    }),
    // Under a cap a gateway without a copy here may have an older one: "No copy listed", not "No copy".
    ...d.notHeard.map((r): GatewayRow => (d.packet.copiesCapped ? { id: r.id, name: named(r), state: "off", status: "No copy listed", tone: "muted", ...blank }
      : { id: r.id, name: named(r), state: "none", status: "No copy", tone: "elevated", ...blank })),
    ...d.unknown.map((r): GatewayRow => ({ id: r.id, name: named(r), state: "off", status: "Not listening", tone: "muted", ...blank })),
  ];
}

export type Step =
  | { role: "sender"; label: string; chip: string; id?: string }
  | { role: "repeater"; n: number; label: string; chip: string; named: boolean; id?: string }
  | { role: "receiver"; label: string; chip: string; id: string };
/**
 * A copy's way to its gateway, in order: the sender, each repeater, the
 * gateway. The sender is known only where the record is certain: a radio
 * check's sending radio, an announcement's own node. `text` is the same in
 * one line, for a reader who is not shown the steps.
 */
export function pathSteps(copy: Copy, packet: Packet): { steps: Step[]; text: string } {
  const from = packet.kind === "RADIO_CHECK" ? packet.check?.sender : packet.kind === "ADVERT" ? packet.sender : null;
  const first: Step = nameText(from?.name) ? { role: "sender", label: nameText(from?.name), chip: "", id: from!.id } : { role: "sender", label: "Sender", chip: "Unknown" };
  const hops = copy.path.map((hop, i): Step => { const w = hopWords(hop); return { role: "repeater", n: i + 1, label: w.label, chip: w.chip, named: w.named, id: w.id }; });
  const last: Step = { role: "receiver", label: named(copy.radio), chip: copy.hops === null ? "Not repeated" : "", id: copy.radio.id };
  const steps = [first, ...hops, last];
  return { steps, text: steps.map((x) => (x.chip ? `${x.label} (${x.chip.toLowerCase()})` : x.label)).join(", then ") };
}

/** The packet's own facts, kept folded: what nobody needs to follow its path. */
export function packetFacts(p: Packet, copies: Pick<Copy, "hops">[] = []): { label: string; value: string }[] {
  // One copy whose hops are the packet's most: the tile above already says it.
  const said = copies.length === 1 && (copies[0].hops ?? null) === (p.maxHops ?? null);
  return [
    { label: "Kind", value: kindWords(p.kind).label },
    { label: "Sent", value: p.route === "FLOOD" ? "Flooded" : "Not flooded" },
    ...(said ? [] : [{ label: "Longest path", value: p.maxHops === null || p.maxHops === undefined ? "No hops" : hopsText(p.maxHops) }]),
  ];
}

/** Everything longer than a label, said once and kept folded on the page. */
export const ABOUT_DATA: string[] = [
  "Broadcasts SIERRA's gateway radios recorded. Only a message on a public channel has its text here; messages addressed to one node are never listed. The record is kept about 7 days.",
  "A hop is a repeater that passed the packet on, recorded as the first bytes of its key. It is named when one known node has them; “1 of 4” means four do, and which one cannot be told.",
  "Not listening: the gateway was not on record then, so nothing is known. No copy: it was listening and recorded none.",
  "With one gateway listening, the path is how the packet reached that gateway, not how far it spread. Hops and signal are each gateway's first copy; signal is the last hop only.",
  "A name on a message is what its sender typed. Nobody verifies it.",
];

/** The same without its labels, for a column headed "SNR · RSSI". */
export const signalShort = (copy: Pick<Copy, "snr" | "rssi">) =>
  [Number.isFinite(copy.snr) ? `${signed(Math.round(copy.snr * 10) / 10)} dB` : "", Number.isFinite(copy.rssi) ? `${signed(copy.rssi)} dBm` : ""].filter(Boolean).join(" · ");
export type LinkRow = { from: string; to: string; copies: number; chip: string };
/**
 * Whether the gateways' copies came in over different last hops. Only then is
 * the last hop a column of the table: otherwise the path already shows it.
 */
export function lastHopsDiffer(d: PacketDetail): boolean {
  const keys = new Set(d.copies.map((c) => { const hop = c.path.at(-1); return hop ? `${hop.prefix}|${hop.node?.id ?? ""}` : ""; }));
  return keys.size > 1;
}

/** Past this many gateways with a copy, the choice of whose path is shown is a select, not a row of buttons. */
export const PATH_SWITCH_MAX = 5;

/** Every hop the recorded copies show, in the API's order (most seen first). */
export function linkRows(d: PacketDetail): LinkRow[] {
  const end = (hop: Hop) => { const w = hopWords(hop); return w.named ? w.label : `${w.label} (${w.chip.toLowerCase()})`; };
  return d.links.map((link) => ({
    from: end(link.from),
    to: link.toReceiver ? (link.to.node ? named(link.to.node) : "The gateway") : end(link.to),
    copies: link.copies,
    // Two repeaters in a row with one prefix cannot be told apart.
    chip: link.samePrefix ? "Same prefix" : "",
  }));
}

/** Why a packet could not be shown. A 404 is an ordinary answer here: the record is short and some packets are never listed. */
export function packetFailure(error: unknown): { title: string; text: string; missing: boolean } {
  const status = typeof error === "object" && error !== null && "status" in error ? Number((error as { status: unknown }).status) : 0;
  if (status === 404 || status === 400) return { missing: true, title: "This packet is not on record", text: "Records are kept about 7 days." };
  return { missing: false, title: "This packet could not be read", text: "The service did not answer." };
}

/** Under the title of the list: what it is, in a line. */
export const ABOUT = "Broadcasts SIERRA's gateway radios recorded, newest first.";
/** The one caveat the page carries in the open. */
export const CAVEAT = "What the gateways heard is not everything that was sent.";
