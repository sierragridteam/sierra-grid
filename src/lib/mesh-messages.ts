/**
 * Messages on public channels: what the page says about the text messages
 * SIERRA's gateway radios heard on the channels the Grid publishes. Pure, so
 * every word is tested.
 *
 * The rules, which are the product's:
 * - A sender's name and a message's text are what a stranger typed into a
 *   radio. The name is not verified; both are shown as plain text and nothing
 *   in them is ever markup or a link.
 * - `receivers` are radios with a copy of the packet. That a packet was
 *   received says nothing about its wording: how many gateways reported the
 *   same text is `corroboratedBy`, which can be 1 or 0.
 * - A gateway missing from a message's receivers may not have been listening.
 *   Nothing here says a gateway "missed" a message; the packet's page does.
 * - An empty channel is what the gateways heard, never proof that the channel
 *   was quiet, and it says less still when a gateway was not reporting, the
 *   record is behind, or older messages have not been read.
 */
import { regionTimeZone } from "./time.ts";
import { hopsText, packetClock, packetDay, type Reporting } from "./mesh-packets.ts";

export type MessageReceiver = { radio: { id: string; name: string }; heardAt: string; hops: number | null; late: boolean };
export type Message = {
  channel: string; text: string; senderName: string; sentAt: string; firstHeardAt: string; hash: string;
  firstHops: number | null; maxHops: number | null; receivers: MessageReceiver[]; corroboratedBy: number; copiesCapped: boolean;
};

const MIN = 60_000;
const ms = (value: unknown) => (typeof value === "string" && value ? Date.parse(value) : NaN);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const list = (items: string[]) => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const dated = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayAndMinute = (t: number) => `${dated.format(t)} PT`;

// ---- A stranger's text -------------------------------------------------------

/**
 * Characters a reader cannot see and that can change what they do see: C0 and
 * C1 controls, the marks and embeddings that reverse a text's direction,
 * zero-width characters, the byte-order mark, line and paragraph separators,
 * tag characters and interlinear annotation. The service takes these out
 * before it keeps a message; this is the page's own guard, for a service that
 * one day does not. The zero-width joiner stays: emoji sequences are made
 * with it.
 */
const UNSEEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]|\uDB40[\uDC00-\uDC7F]/g;
/** Characters that are there and draw nothing: spaces of every kind, the Hangul fillers, the blank Braille cell. A name or a text made only of these is not one. */
const BLANK = /[\s\p{Z}\u115F\u1160\u2800\u3164\uFFA0]/gu;
const drawsNothing = (text: string) => text.replace(BLANK, "") === "";
/** A message is a radio packet: under two hundred bytes. Anything much longer is not one and is cut. */
export const TEXT_MAX = 400, NAME_MAX = 64;
/** A letter carries at most this many combining marks: more is a stack drawn over the lines around it, and a run of hundreds is one unbreakable word. */
export const MARKS_MAX = 4;
/** A message keeps this many lines; the rest of what was typed follows on the last one. A text of five hundred one-letter lines is not a column of the page. */
export const LINES_MAX = 6;
const MARKS = new RegExp(`(\\p{M}{${MARKS_MAX}})\\p{M}+`, "gu");
const cut = (text: string, max: number) => { const chars = [...text]; return chars.length > max ? `${chars.slice(0, max).join("")}…` : text; };
/**
 * A message's text as the page may show it: what was typed, without the
 * characters nobody can see. Still a stranger's words: the view renders the
 * result as a text node, never as markup, and makes no link of anything in it.
 */
export function plainText(value: unknown, max = TEXT_MAX): string {
  if (typeof value !== "string") return "";
  const sound = typeof value.toWellFormed === "function" ? value.toWellFormed() : value;
  const clean = sound.replace(UNSEEN, "").replace(MARKS, "$1").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim();
  if (drawsNothing(clean)) return "";
  const lines = clean.split("\n");
  return cut(lines.length > LINES_MAX ? [...lines.slice(0, LINES_MAX - 1), lines.slice(LINES_MAX - 1).join(" ")].join("\n") : clean, max);
}
/**
 * A name on one line: a sender's, a node's, a gateway's, a channel's. All of
 * them are typed by somebody into a radio, so all get the same guard, and one
 * that draws nothing is no name ("").
 */
export function nameText(value: unknown, max = NAME_MAX): string {
  return cut(plainText(value, Infinity).replace(/\s+/g, " "), max);
}
/** A sender's name on one line. `given` is false when nothing readable was typed. */
export function senderWords(value: unknown): { name: string; given: boolean } {
  const name = nameText(value);
  return name ? { name, given: true } : { name: "No name given", given: false };
}
/** A channel's name as an address may carry it: `Public`, or a hashtag channel. What the service publishes is its own list. */
export const isChannelName = (value: string) => /^#?[\p{L}\p{N}][\p{L}\p{N}_-]{0,47}$/u.test(value);

// ---- One message -------------------------------------------------------------

export const messageKey = (m: { hash: string; firstHeardAt: string }) => `${m.hash}@${m.firstHeardAt}`;
/** Past this, the sender's clock and the gateway's disagree enough to say so. */
export const CLOCK_SKEW_MS = 10 * MIN;
export type MessageView = {
  key: string; hash: string; at: string;
  time: string; day: string;
  sender: string; senderGiven: boolean;
  text: string;
  /** How far the first copy came: "6 hops", "Direct". */
  hops: string;
  /** Which gateways have a copy, each with its own hops. */
  heardBy: string;
  /** How many gateways reported this wording. `weak` when it rests on one host or none. */
  wording: { text: string; weak: boolean };
  /** Said only when the sender's clock is far from when the message was heard. */
  clock: string;
};
export function messageView(m: Message): MessageView {
  const sender = senderWords(m.senderName), text = plainText(m.text);
  const each = m.receivers.map((r) => `${r.radio.name || "A gateway without a name"}${r.hops === null || r.hops === undefined ? "" : r.hops === 0 ? ", directly" : ` after ${plural(r.hops, "hop")}`}${r.late ? " (late)" : ""}`);
  // One gateway: its hops are the first copy's, already said. Several: each has its own.
  const heardBy = !each.length ? "No listed gateway's copy is given" : each.length === 1 ? `Heard by ${m.receivers[0].radio.name || "a gateway without a name"}${m.receivers[0].late ? " (late)" : ""}` : `Heard by ${each.length} gateways: ${each.join("; ")}`;
  const n = m.corroboratedBy;
  const wording = n >= 2 ? { text: `Same text reported by ${n} gateways`, weak: false }
    : n === 1 ? { text: "Text reported by one gateway", weak: true }
    : { text: "No listed gateway reported this text itself", weak: true };
  const sent = ms(m.sentAt), heard = ms(m.firstHeardAt);
  const clock = Number.isFinite(sent) && Number.isFinite(heard) && Math.abs(sent - heard) > CLOCK_SKEW_MS
    ? `The sender's radio dated it ${new Date(sent).getUTCFullYear() < 2025 ? "with a clock that was not set" : dayAndMinute(sent)}; the time shown is when it was heard.` : "";
  return {
    key: messageKey(m), hash: m.hash, at: m.firstHeardAt, time: packetClock(m.firstHeardAt), day: packetDay(m.firstHeardAt),
    sender: sender.name, senderGiven: sender.given, text: text || "(no readable text)",
    hops: m.firstHops === null || m.firstHops === undefined ? "Not repeated" : hopsText(m.firstHops), heardBy, wording, clock,
  };
}

/** What a packet carries of a message, on the packet routes: the same text, name and count, without the receivers. */
export type PacketMessage = { channel: string; text: string; senderName: string; sentAt: string; corroboratedBy: number };
/** A packet's message as the packet list and the open packet show it. Nothing for a packet that has none. */
export function packetMessage(message: PacketMessage | null | undefined): { channel: string; channelName: string; sender: string; senderGiven: boolean; text: string; wording: string } | undefined {
  if (!message) return undefined;
  const sender = senderWords(message.senderName), n = message.corroboratedBy;
  return { channel: message.channel, channelName: nameText(message.channel, CHANNEL_MAX) || "a channel without a name", sender: sender.name, senderGiven: sender.given, text: plainText(message.text) || "(no readable text)",
    wording: n >= 2 ? `Same text reported by ${n} gateways` : n === 1 ? "Text reported by one gateway" : "No listed gateway reported this text itself" };
}

// ---- The channels ------------------------------------------------------------

export type ChannelGroup = { channel: string; messages: Message[] };
/**
 * The conversation, a channel at a time: channels that were heard first, the
 * one with the newest message leading, each newest first; then the published
 * channels with nothing listed, in the service's order. With a filter, that
 * channel alone.
 */
export function groupByChannel(messages: Message[], channels: string[], only = ""): ChannelGroup[] {
  const by = new Map<string, Message[]>();
  for (const m of messages) by.set(m.channel, [...(by.get(m.channel) ?? []), m]);
  const newest = (a: Message, b: Message) => ms(b.firstHeardAt) - ms(a.firstHeardAt) || a.hash.localeCompare(b.hash);
  for (const group of by.values()) group.sort(newest);
  const names = only ? [only] : [...[...by.keys()].sort((a, b) => ms(by.get(b)![0].firstHeardAt) - ms(by.get(a)![0].firstHeardAt) || a.localeCompare(b)), ...channels.filter((c) => !by.has(c))];
  return names.map((channel) => ({ channel, messages: by.get(channel) ?? [] }));
}

export type ListState = {
  loading: boolean; failed: boolean;
  /** Messages read so far, over every channel shown. */
  count: number;
  /** The service has older messages in the window that were not read. */
  more: boolean;
  /** Where the window read starts, as the service answered it. */
  from: string | null;
  /** The channel the list is filtered to, or "". */
  channel: string;
  /** Whether the gateways' record is current (`reporting` in `mesh-packets.ts`). */
  stream: Reporting["state"];
  /** Gateways that reported before and are not reporting now: what they would have heard is unknown. */
  quiet: number;
};
const sinceOf = (s: Pick<ListState, "from">) => (Number.isFinite(ms(s.from)) ? `since ${dayAndMinute(ms(s.from))}` : "");
/** The line above the conversation: how many are shown, and whether that is all of the window read. */
export function listCount(s: ListState): string {
  if (s.failed && !s.count) return "The messages could not be read.";
  if (s.loading && !s.count) return "Reading the messages…";
  const on = s.channel ? ` on ${nameText(s.channel, CHANNEL_MAX)}` : "", since = sinceOf(s);
  if (!s.count) return s.more ? `No message${on} in the part of the record read so far; older ones have not been read.` : `No message${on} listed.`;
  if (s.more) return `The ${s.count === 1 ? "newest message" : `${s.count.toLocaleString("en-US")} newest messages`}${on}${since ? `; the record goes back to ${dayAndMinute(ms(s.from))}` : ""}`;
  return since ? `${plural(s.count, "message")}${on}: every one the gateways recorded ${since}` : `${plural(s.count, "message")}${on}`;
}
/**
 * What reading one older page leaves to do. The list asks for the next page by
 * itself as the reader nears its end, so it must not ask when asking cannot
 * get anywhere: a place to continue from that is the place just asked for is
 * `stuck` (asking again is the same request, forever), and a page that adds
 * no message the list lacks is `stalled` (the reader may ask for more by
 * hand, one request a press).
 */
export function olderStep(held: Iterable<string>, pageKeys: string[], asked: string, page: { truncated: boolean; nextBefore: string }): { next: string; stalled: boolean; stuck: boolean } {
  const next = page.truncated ? page.nextBefore : "";
  if (next && next === asked) return { next: "", stalled: false, stuck: true };
  const have = new Set(held);
  return { next, stuck: false, stalled: !!next && !pageKeys.some((key) => !have.has(key)) };
}
/** Said under the list when the service gave no new place to continue from: the list is not the whole record. */
export const STUCK = "The service gave the same place to continue from twice, so older messages were not read. This is not the whole record.";
/** Under the last message once nothing older remains in the window read. */
export function listEnd(s: ListState): string {
  const since = sinceOf(s);
  return s.more || !s.count || !since ? "" : `That is every message recorded ${since}. Older ones have been removed from the record.`;
}
/**
 * What channels with nothing listed mean, said once for all of them. Never
 * "quiet": the most the record can say is that the gateways recorded nothing,
 * and it says less when one is not reporting, when the record is not current
 * or could not be checked, or while older messages are unread. Which gateways
 * are reporting is known for now only (the delivery record's last day), so
 * nothing here says they were listening through the whole window read.
 */
export function channelsEmpty(channels: string[], s: ListState): { title: string; text: string; known: boolean } {
  const names = list(channels.map((c) => nameText(c, CHANNEL_MAX) || "a channel without a name"));
  const title = `Nothing listed on ${names}`;
  if (s.failed) return { title, known: false, text: "The messages could not be read, so nothing is said about " + (channels.length === 1 ? "this channel." : "these channels.") };
  if (s.more) return { title: `Nothing on ${names} so far`, known: false, text: "Only the newest part of the record has been read. Older messages have not been looked at, so this is not “none on record”." };
  if (s.stream === "loading") return { title, known: false, text: "Checking whether the gateways' record is current…" };
  if (s.stream === "unknown") return { title, known: false, text: "Whether the gateways are reporting could not be checked, so an empty channel here does not mean nothing was sent." };
  if (s.stream !== "current") return { title, known: false, text: "The gateways' record is not current, so an empty channel here does not mean nothing was sent." };
  const since = sinceOf(s);
  if (!since) return { title, known: false, text: "The service did not say what period it read, so nothing is concluded from an empty channel." };
  const before = "Which gateways were listening before the last day is not shown here.";
  if (s.quiet > 0)
    return { title: `Nothing recorded on ${names} ${since}`, known: false,
      text: `${plural(s.quiet, "gateway")} ${s.quiet === 1 ? "is" : "are"} not reporting now, and what ${s.quiet === 1 ? "it" : "they"} would have heard is unknown. ${before} This is only what was recorded.` };
  return { title: `Nothing recorded on ${names} ${since}`, known: true, text: `That is what the gateways recorded while they were listening. ${before} It is not proof that nobody used ${channels.length === 1 ? "the channel" : "these channels"}.` };
}
/** One channel's, for a list filtered to it. */
export const channelEmpty = (channel: string, s: ListState) => channelsEmpty([channel], s);
/** A channel's name is the service's, and still a string from outside: one line, cut to this length. */
export const CHANNEL_MAX = 48;
/** When the service publishes no channel at all. */
export const NO_CHANNELS = { title: "No channel is published", text: "The Grid lists no public channel right now, so there is no message to show. That is a setting of the service, not a quiet mesh." };

/** The gateways, in one line beside the conversation. */
export function gatewayLine(rep: Reporting): string {
  if (rep.state === "current" && rep.radios.length)
    return `${plural(rep.radios.length, "gateway")} reporting: ${list(rep.radios.map((r) => r.name || "a gateway without a name"))}.${rep.quiet.length ? ` ${plural(rep.quiet.length, "other")} not reporting now: what ${rep.quiet.length === 1 ? "it hears" : "they hear"} is unknown.` : ""}`;
  return rep.line;
}

/**
 * Said above the conversation when its newest end cannot be trusted: the
 * gateways' record is behind or silent. Empty while records are arriving.
 */
export function recordWarning(rep: Reporting, about: "messages" | "reach" = "messages"): string {
  if (!rep.warning) return "";
  if (rep.state === "behind")
    return `${rep.warning.split(". ")[0]}. ${about === "messages" ? "Messages sent after that are not here; that does not mean the channels were quiet." : "What the gateways heard after that is not here; that does not mean they heard nothing."}`;
  return about === "messages" ? "No gateway radio is sending what it hears, or reporting is switched off. A message missing here was not recorded; that does not mean it was not sent."
    : "No gateway radio is sending what it hears, or reporting is switched off. A gateway with nothing here is not a gateway that hears nobody.";
}

/** Said once on the page: what is listed, whose words these are, and what is never here. */
export const ABOUT = "Text messages SIERRA's gateway radios heard on the public channels, newest first. A name is whatever the sender typed into their radio: nobody verifies it, and it proves nothing about who sent a message.";
export const NAMES_NOTE = "Names and text are shown as typed. A name is not verified.";
export const HOW_TO_READ: { term: string; text: string }[] = [
  { term: "Hops", text: "How many repeaters passed the first copy on before a gateway heard it. “Direct” is none." },
  { term: "Heard by", text: "The gateways that recorded a copy of the packet. A gateway that is not named may not have been listening; the packet's page says which were listening and have no copy." },
  { term: "Same text", text: "How many gateways reported this wording themselves. A message reported by one gateway rests on that one host." },
  { term: "Not here", text: "Private channels and direct messages are never published. Nor is anything no gateway heard, or anything older than about 7 days." },
];
