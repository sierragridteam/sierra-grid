import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT, CHANNEL_MAX, CLUSTER_MAX, CUT_MARK, CUT_NOTE, NAMES_NOTE, STUCK, tidyText, olderStep, CLOCK_SKEW_MS, HOW_TO_READ, LINES_MAX, MARKS_MAX, NAME_MAX, NO_CHANNELS, TEXT_MAX, channelEmpty, channelsEmpty, nameText, gatewayLine, groupByChannel, isChannelName, listCount, listEnd,
  messageKey, messageView, packetMessage, plainText, recordWarning, senderWords,
} from "../src/lib/mesh-messages.ts";
import { reporting } from "../src/lib/mesh-packets.ts";

// Every name, text and id here is invented.
const cp = (...codes) => String.fromCodePoint(...codes);
const ridge = { id: "meshcore:" + "0a".repeat(32), name: "TEST Ridge Gtwy" }, harbor = { id: "meshcore:" + "0b".repeat(32), name: "TEST Harbor Gtwy" };
const message = (over = {}) => ({
  channel: "Public", text: "Test message one", senderName: "Example Sender", sentAt: "2026-12-10T19:53:37Z", firstHeardAt: "2026-12-10T19:53:39.039Z", hash: "00000000000000a1",
  firstHops: 6, maxHops: 7, corroboratedBy: 1, copiesCapped: false, receivers: [{ radio: ridge, heardAt: "2026-12-10T19:53:39.039Z", hops: 6, late: false }], ...over,
});
const now = Date.parse("2026-12-10T20:35:00Z");
const delivery = (over = {}) => ({ state: "ready", value: { stream: { lastReceivedAt: "2026-12-10T20:33:30Z", rolledUpThrough: "2026-12-10T20:00:00Z" }, receivers: [{ ...ridge, lastHeardHour: "2026-12-10T19:00:00Z" }], ...over } });
const list = (over = {}) => ({ loading: false, failed: false, count: 0, more: false, from: "2026-12-04T03:00:00Z", channel: "", stream: "current", quiet: 0, ...over });

test("text is what was typed without the characters nobody can see", () => {
  // A right-to-left override, an isolate, a zero-width space, a byte-order mark, a NUL, an escape and a C1 control are taken out.
  const hidden = `ab${cp(0x202e)}cd${cp(0x2066)}e${cp(0x200b)}f${cp(0xfeff)}g${cp(0)}h${cp(0x1b)}[31mi${cp(0x85)}j${cp(0x2069)}`;
  assert.equal(plainText(hidden), "abcdefgh[31mij");
  // Tag characters (invisible letters) and the soft hyphen go; the zero-width joiner of an emoji sequence stays.
  assert.equal(plainText(`x${cp(0xe0041)}${cp(0xad)}y`), "xy");
  const family = cp(0x1f468, 0x200d, 0x1f469);
  assert.equal(plainText(family), family);
  // Visible text is not touched: markup stays the characters it is, and a URL stays text.
  assert.equal(plainText('<img src=x onerror="alert(1)"> https://example.test/a?b=1&c=2'), '<img src=x onerror="alert(1)"> https://example.test/a?b=1&c=2');
  // Line breaks survive, runs of them and of spaces do not, and a carriage return is not a line.
  assert.equal(plainText("  one \t two\r\n\n\n\nthree  "), "one two\nthree");
  // A lone surrogate cannot break what is rendered after it.
  assert.equal(plainText(`a${"\ud83d"}b`), `a${cp(0xfffd)}b`);
  assert.equal(plainText(null), "");
  assert.equal(plainText(42), "");
  const long = plainText("x".repeat(TEXT_MAX + 50));
  assert.equal(long, "x".repeat(TEXT_MAX) + CUT_MARK);
  // The cut is told apart from the text: a typed "…" is not one.
  assert.deepEqual(tidyText("x".repeat(TEXT_MAX + 50)), { text: "x".repeat(TEXT_MAX), cut: true, tidied: true });
  assert.deepEqual(tidyText("and then…"), { text: "and then…", cut: false, tidied: false });
});

test("a sender's name is one line, cut to length, and its absence is said", () => {
  assert.deepEqual(senderWords(" Example\n Sender "), { name: "Example Sender", given: true });
  assert.deepEqual(senderWords(cp(0x202e) + cp(0x200b)), { name: "No name given", given: false });
  assert.deepEqual(senderWords(""), { name: "No name given", given: false });
  assert.equal(senderWords("n".repeat(200)).name, "n".repeat(NAME_MAX) + CUT_MARK);
});

test("a channel in an address has to look like one", () => {
  for (const ok of ["Public", "#fire", "#sierrahwy4", "#mother_lode-2"]) assert.ok(isChannelName(ok), ok);
  for (const bad of ["", "#", "##fire", "a b", "<script>", "#fire&x=1", "x".repeat(60), "../x"]) assert.ok(!isChannelName(bad), bad);
});

test("a message says how far it came, who has a copy, and how many gateways reported its wording", () => {
  const one = messageView(message());
  assert.deepEqual([one.time, one.day, one.sender, one.text, one.hops], ["11:53:39", "Thu, Dec 10", "Example Sender", "Test message one", "6 hops"]);
  assert.equal(one.heardBy, "Heard by TEST Ridge Gtwy", "one gateway's hops are the first copy's, said once");
  assert.deepEqual(one.wording, { text: "Text reported by one gateway", weak: true });
  assert.equal(one.clock, "");
  assert.equal(one.key, messageKey(message()));
  // Two gateways with a copy, one of them late; both reported the wording.
  const two = messageView(message({ corroboratedBy: 2, firstHops: 0, receivers: [{ radio: ridge, heardAt: "", hops: 0, late: false }, { radio: harbor, heardAt: "", hops: 12, late: true }] }));
  assert.equal(two.hops, "Direct");
  assert.equal(two.heardBy, "Heard by 2 gateways: TEST Ridge Gtwy, directly; TEST Harbor Gtwy after 12 hops (late)");
  assert.deepEqual(two.wording, { text: "Same text reported by 2 gateways", weak: false });
  // Copies are not confirmations: two radios have the packet, one reported the text.
  const copies = messageView(message({ corroboratedBy: 1, receivers: [{ radio: ridge, heardAt: "", hops: 3, late: false }, { radio: harbor, heardAt: "", hops: 4, late: false }] }));
  assert.match(copies.heardBy, /^Heard by 2 gateways/);
  assert.equal(copies.wording.text, "Text reported by one gateway");
  // Served with no listed gateway behind its wording.
  assert.deepEqual(messageView(message({ corroboratedBy: 0 })).wording, { text: "No listed gateway reported this text itself", weak: true });
  // Not flooded, no receivers given, nothing readable typed.
  const bare = messageView(message({ firstHops: null, receivers: [], text: cp(0x200b), senderName: "" }));
  assert.deepEqual([bare.hops, bare.heardBy, bare.text, bare.sender, bare.senderGiven], ["Not repeated", "No listed gateway's copy is given", "(no readable text)", "No name given", false]);
  // No word of a miss anywhere: a gateway that is not named may not have been listening.
  for (const v of [one, two, copies, bare]) assert.doesNotMatch(JSON.stringify(v), /missed|did not hear|not heard by|not delivered|confirmed/i);
});

test("a sender's clock that is far off is said, and the time shown stays when it was heard", () => {
  assert.equal(messageView(message({ sentAt: new Date(Date.parse("2026-12-10T19:53:39Z") - CLOCK_SKEW_MS + 1000).toISOString() })).clock, "");
  assert.equal(messageView(message({ sentAt: "2026-12-09T22:02:00Z" })).clock, "The sender's radio dated it Dec 9, 14:02 PT; the time shown is when it was heard.");
  assert.equal(messageView(message({ sentAt: "1970-01-01T00:04:00Z" })).clock, "The sender's radio dated it with a clock that was not set; the time shown is when it was heard.");
  assert.equal(messageView(message({ sentAt: "" })).clock, "");
});

test("the conversation is a channel at a time: heard channels first, newest leading, then the published ones with nothing", () => {
  const channels = ["#fire", "#motherlode", "Public"];
  const all = [message({ hash: "1", firstHeardAt: "2026-12-10T10:00:00Z" }), message({ hash: "2", channel: "#fire", firstHeardAt: "2026-12-10T12:00:00Z" }), message({ hash: "3", firstHeardAt: "2026-12-10T11:00:00Z" })];
  const groups = groupByChannel(all, channels);
  assert.deepEqual(groups.map((g) => [g.channel, g.messages.map((m) => m.hash)]), [["#fire", ["2"]], ["Public", ["3", "1"]], ["#motherlode", []]]);
  // A filter shows that channel alone, even with nothing in it.
  assert.deepEqual(groupByChannel(all, channels, "#motherlode"), [{ channel: "#motherlode", messages: [] }]);
  assert.deepEqual(groupByChannel(all, channels, "Public").map((g) => g.messages.length), [2]);
  // A message on a channel the list does not name still has its section.
  assert.deepEqual(groupByChannel([message({ channel: "#new" })], channels).map((g) => g.channel), ["#new", "#fire", "#motherlode", "Public"]);
  assert.deepEqual(groupByChannel([], []), []);
});

test("the count says whether it is all of the window read", () => {
  assert.equal(listCount(list({ loading: true })), "Reading the messages…");
  assert.equal(listCount(list({ failed: true })), "The messages could not be read.");
  assert.equal(listCount(list({ count: 56 })), "56 messages: every one the gateways recorded since Dec 3, 19:00 PT");
  assert.equal(listCount(list({ count: 1, channel: "#fire" })), "1 message on #fire: every one the gateways recorded since Dec 3, 19:00 PT");
  assert.equal(listCount(list({ count: 100, more: true })), "The 100 newest messages; the record goes back to Dec 3, 19:00 PT");
  assert.equal(listCount(list({ count: 0, more: true, channel: "#fire" })), "No message on #fire in the part of the record read so far; older ones have not been read.");
  assert.equal(listCount(list({ count: 3, from: null })), "3 messages");
  assert.equal(listEnd(list({ count: 56 })), "That is every message recorded since Dec 3, 19:00 PT. Older ones have been removed from the record.");
  assert.equal(listEnd(list({ count: 56, more: true })), "");
  assert.equal(listEnd(list({ count: 0 })), "");
});

test("an empty channel is what the gateways heard, and less when one was down, the record is behind, or the read failed", () => {
  const heard = channelEmpty("#fire", list());
  assert.equal(heard.title, "Nothing recorded on #fire since Dec 3, 19:00 PT");
  assert.match(heard.text, /not proof that nobody used the channel/);
  // Who is reporting is known for now only: nothing says the gateways listened through the whole window.
  assert.match(heard.text, /^That is what the gateways recorded while they were listening\. Which gateways were listening before the last day is not shown here\./);
  assert.doesNotMatch(heard.text, /every gateway|all that time|the whole/i);
  assert.equal(heard.known, true);
  // A gateway that was not reporting: unknown for it, never "nothing".
  const down = channelEmpty("#fire", list({ quiet: 1 }));
  assert.equal(down.title, "Nothing recorded on #fire since Dec 3, 19:00 PT");
  assert.equal(down.text, "1 gateway is not reporting now, and what it would have heard is unknown. Which gateways were listening before the last day is not shown here. This is only what was recorded.");
  assert.equal(down.known, false);
  assert.match(channelEmpty("#fire", list({ quiet: 2 })).text, /^2 gateways are not reporting now, and what they would have heard is unknown/);
  // Nothing is concluded from a stale, unchecked or unread record, an unread tail, or a failed read.
  const cases = [list({ stream: "behind" }), list({ stream: "silent" }), list({ stream: "unknown" }), list({ stream: "loading" }), list({ more: true }), list({ failed: true }), list({ from: null })];
  for (const s of cases) {
    const empty = channelEmpty("#fire", s);
    assert.equal(empty.known, false);
    assert.doesNotMatch(`${empty.title} ${empty.text}`, /Nothing heard on|is silent|was quiet\b|no one|nobody used/i, JSON.stringify(s));
  }
  assert.match(channelEmpty("#fire", list({ stream: "behind" })).text, /record is not current, so an empty channel here does not mean nothing was sent/);
  assert.match(channelEmpty("#fire", list({ stream: "unknown" })).text, /could not be checked/);
  assert.equal(channelEmpty("#fire", list({ more: true })).title, "Nothing on #fire so far");
  assert.match(channelEmpty("#fire", list({ failed: true })).text, /could not be read, so nothing is said/);
  // No wording anywhere calls a channel silent.
  for (const s of [list(), list({ quiet: 1 }), ...cases]) assert.doesNotMatch(JSON.stringify(channelEmpty("#fire", s)), /silent|not delivered/i);
  assert.match(NO_CHANNELS.text, /not a quiet mesh/);
  // Several empty channels are one statement, not a heading and a paragraph each.
  const many = channelsEmpty(["#fire", "#roads", "#weather"], list());
  assert.equal(many.title, "Nothing recorded on #fire, #roads and #weather since Dec 3, 19:00 PT");
  assert.match(many.text, /not proof that nobody used these channels/);
  // A channel's name is a string from outside: one line, cut.
  assert.equal([...channelsEmpty(["#" + "w".repeat(300)], list()).title].length < 120, true);
});

test("a text cannot be taller or wider than a message: marks on a letter and lines are bounded", () => {
  // One letter under six hundred combining marks is one letter with a few.
  const stacked = plainText("Z" + cp(0x0301).repeat(600) + " after");
  assert.equal(stacked, "Z" + cp(0x0301).repeat(MARKS_MAX) + " after");
  // An accent or two, as real names carry, is untouched.
  assert.equal(plainText("e" + cp(0x0301) + "a" + cp(0x0308, 0x0304)), "e" + cp(0x0301) + "a" + cp(0x0308, 0x0304));
  // Five hundred one-letter lines keep the first lines; the rest follows on the last one, up to a message's length.
  const tall = plainText(Array.from({ length: 499 }, () => "x").join("\n"));
  assert.equal(tall.split("\n").length, LINES_MAX);
  assert.ok([...tall].length <= TEXT_MAX + CUT_MARK.length && tall.endsWith(CUT_MARK));
  assert.equal(plainText(Array.from({ length: 9 }, (_, i) => `l${i}`).join("\n")), "l0\nl1\nl2\nl3\nl4\nl5 l6 l7 l8");
  assert.equal(plainText("one\n\n\ntwo"), "one\ntwo");
});

test("a name that draws nothing is no name", () => {
  for (const blank of [cp(0x3164), cp(0x3164, 0x3164, 0x20), cp(0x2800), cp(0x115f, 0x1160), cp(0xffa0), cp(0x3000), cp(0x200b, 0x2060)]) {
    assert.deepEqual(senderWords(blank), { name: "No name given", given: false }, [...blank].map((c) => c.codePointAt(0).toString(16)).join(" "));
    assert.equal(nameText(blank), "");
  }
  // A filler inside a real name does not make the name blank.
  assert.equal(senderWords(`Example${cp(0x3164)}Sender`).given, true);
  assert.equal(nameText("x".repeat(100), CHANNEL_MAX), "x".repeat(CHANNEL_MAX) + CUT_MARK);
});

test("the record's warning is about messages, and there is none while records arrive", () => {
  assert.equal(recordWarning(reporting(delivery(), now)), "");
  const behind = recordWarning(reporting(delivery({ stream: { lastReceivedAt: "2026-12-10T17:33:00Z", rolledUpThrough: "2026-12-10T17:00:00Z" } }), now));
  assert.equal(behind, "No gateway radio has sent a record since Dec 10, 09:33 PT. Messages sent after that are not here; that does not mean the channels were quiet.");
  const silent = recordWarning(reporting(delivery({ stream: { lastReceivedAt: null, rolledUpThrough: null }, receivers: [] }), now));
  assert.match(silent, /A message missing here was not recorded; that does not mean it was not sent\./);
  assert.equal(recordWarning(reporting({ state: "failed" }, now)), "");
});

test("who was listening: the gateways reporting, and the ones that are not as unknown", () => {
  assert.equal(gatewayLine(reporting(delivery(), now)), "1 gateway reporting: TEST Ridge Gtwy.");
  const withQuiet = reporting(delivery({ receivers: [{ ...ridge, lastHeardHour: "2026-12-10T19:00:00Z" }, { ...harbor, lastHeardHour: "2026-12-09T08:00:00Z" }] }), now);
  assert.equal(gatewayLine(withQuiet), "1 gateway reporting: TEST Ridge Gtwy. 1 other not reporting now: what it hears is unknown.");
  assert.equal(gatewayLine(reporting({ state: "failed" }, now)), "Which gateway radios are reporting could not be read.");
  assert.match(gatewayLine(reporting(delivery({ stream: { lastReceivedAt: "2026-12-10T17:33:00Z", rolledUpThrough: "2026-12-10T17:00:00Z" } }), now)), /not known/);
});

test("a packet's message is worded as the conversation words it, and a packet without one has none", () => {
  assert.equal(packetMessage(null), undefined);
  assert.equal(packetMessage(undefined), undefined);
  const said = packetMessage({ channel: "Public", text: `Hello${cp(0x202e)} there`, senderName: "", sentAt: "", corroboratedBy: 2 });
  assert.deepEqual(said, { channel: "Public", channelName: "Public", sender: "No name given", senderGiven: false, textCut: false, tidied: "", text: "Hello there", wording: "Same text reported by 2 gateways" });
});

test("what is said once: names are unverified, and what is never here", () => {
  assert.match(ABOUT, /nobody verifies it, and it proves nothing about who sent a message/);
  const key = HOW_TO_READ.map((k) => `${k.term}: ${k.text}`).join(" ");
  assert.match(key, /may not have been listening/);
  assert.match(key, /Private channels and direct messages are never published/);
  assert.match(key, /rests on that one host/);
});

test("the list never asks for an older page that cannot get it anywhere", () => {
  // The place to continue from is the place just asked for: asking again is the same request, forever.
  assert.deepEqual(olderStep(["a"], ["b"], "same", { truncated: true, nextBefore: "same" }), { next: "", stalled: false, stuck: true });
  // A page of messages the list already holds adds nothing: no more is asked for without the reader.
  assert.deepEqual(olderStep(["a", "b"], ["a", "b"], "c1", { truncated: true, nextBefore: "c2" }), { next: "c2", stalled: true, stuck: false });
  assert.deepEqual(olderStep(["a"], [], "c1", { truncated: true, nextBefore: "c2" }), { next: "c2", stalled: true, stuck: false });
  // A page with something new goes on by itself, and the last page ends the list.
  assert.deepEqual(olderStep(["a"], ["a", "b"], "c1", { truncated: true, nextBefore: "c2" }), { next: "c2", stalled: false, stuck: false });
  assert.deepEqual(olderStep(["a"], ["b"], "c1", { truncated: false, nextBefore: "ignored" }), { next: "", stalled: false, stuck: false });
  assert.match(STUCK, /older messages were not read\. This is not the whole record\./);
});

test("one drawn character is bounded whole: joiners between groups of marks do not get round it", () => {
  const mark = cp(0x0301), zwj = cp(0x200d);
  // Z, then 120 groups of four marks and a joiner: one cluster of 601 code points as typed.
  const hostile = tidyText("Z" + (mark.repeat(4) + zwj).repeat(120) + " after");
  const first = hostile.text.split(" ")[0];
  assert.ok([...first].length <= CLUSTER_MAX, String([...first].length));
  assert.ok([...first].filter((c) => /\p{M}/u.test(c)).length <= MARKS_MAX);
  assert.equal(hostile.text.endsWith(" after"), true);
  assert.equal(hostile.tidied, true);
  assert.equal(first.endsWith(zwj), false);
  assert.ok([...nameText("Z" + (mark.repeat(4) + zwj).repeat(120))].length <= CLUSTER_MAX);
  // A chain of two hundred joined emoji is one cluster too.
  const chain = tidyText(Array.from({ length: 200 }, () => cp(0x1f468)).join(zwj));
  assert.ok([...chain.text].length <= CLUSTER_MAX);
  assert.equal(chain.text.endsWith(zwj), false);
});

test("real writing keeps every mark: Tibetan, Thai, Vietnamese, Devanagari, Arabic, Hebrew, and emoji sequences", () => {
  const real = {
    // A Tibetan stack: a head letter, three subjoined letters, two vowel signs and two further marks.
    tibetan: cp(0x0f66, 0x0f90, 0x0fb2, 0x0fb1, 0x0f74, 0x0f7e, 0x0f71, 0x0f83) + cp(0x0f0b) + cp(0x0f56, 0x0f66, 0x0f92, 0x0fb2, 0x0f74, 0x0f56, 0x0f66),
    thai: cp(0x0e19, 0x0e49, 0x0e33, 0x0e17, 0x0e35, 0x0e48, 0x0e01, 0x0e47),
    vietnamese: "Vie" + cp(0x0302, 0x0323) + "t Nam, tie" + cp(0x0302, 0x0301) + "ng Vie" + cp(0x0302, 0x0323) + "t",
    devanagari: cp(0x0938, 0x094d, 0x0924, 0x094d, 0x0930, 0x0940, 0x0902) + cp(0x0915, 0x094d, 0x0937, 0x093f),
    arabic: cp(0x0628, 0x0650, 0x0633, 0x0652, 0x0645, 0x0650, 0x0020, 0x0627, 0x0644, 0x0644, 0x0651, 0x064e, 0x0670, 0x0647, 0x0650),
    hebrew: cp(0x05d1, 0x05bc, 0x05b0, 0x05e8, 0x05b5, 0x05d0, 0x05e9, 0x05c1, 0x05b4, 0x0596, 0x05d9, 0x05ea),
    family: cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467, 0x200d, 0x1f466),
    couple: cp(0x1f469, 0x1f3fd, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f468, 0x1f3fb),
    flag: cp(0x1f1e8, 0x1f1ed),
    wave: cp(0x1f44b, 0x1f3fe),
  };
  for (const [name, text] of Object.entries(real)) {
    assert.deepEqual(tidyText(text), { text, cut: false, tidied: false }, name);
    assert.equal(nameText(text), text, name);
  }
});

test("a cut falls between drawn characters: no half flag, no stripped skin tone, no joiner left hanging", () => {
  const flag = cp(0x1f1e8, 0x1f1ed), wave = cp(0x1f44b, 0x1f3fe), family = cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
  // Room for three code points: one flag (two), and not half of the next.
  assert.deepEqual(tidyText(flag.repeat(5), 3), { text: flag, cut: true, tidied: true });
  assert.deepEqual(tidyText("ab" + wave, 3), { text: "ab", cut: true, tidied: true });
  assert.deepEqual(tidyText("a" + family + "b", 4), { text: "a", cut: true, tidied: true });
  assert.equal(nameText("ab" + wave, 3), "ab" + CUT_MARK);
  // What fits is not cut.
  assert.deepEqual(tidyText("a" + family, 6), { text: "a" + family, cut: false, tidied: false });
});

test("a text or name with nothing left after neutralising is not given", () => {
  for (const nothing of [cp(0x200d), cp(0x200d, 0x200d), cp(0x200d, 0x200b), cp(0x0301), cp(0xfe0f), ` ${cp(0x200d)} `]) {
    assert.equal(tidyText(nothing).text, "", [...nothing].map((c) => c.codePointAt(0).toString(16)).join(" "));
    assert.equal(nameText(nothing), "");
    assert.deepEqual(senderWords(nothing), { name: "No name given", given: false });
  }
  assert.equal(messageView(message({ text: cp(0x200d) })).text, "(no readable text)");
  // A joiner at either end of real text goes; one inside an emoji sequence stays.
  assert.equal(plainText(`${cp(0x200d)}hello${cp(0x200d)}`), "hello");
});

test("a message the page changed says so and is not called as typed", () => {
  assert.equal(messageView(message()).tidied, "");
  assert.equal(messageView(message()).textCut, false);
  const cutOne = messageView(message({ text: "x".repeat(TEXT_MAX + 1) }));
  assert.deepEqual([cutOne.textCut, cutOne.tidied], [true, "This page shows only the start of the text: it is longer than a message can be."]);
  assert.equal(cutOne.text.includes("…") || cutOne.text.includes(CUT_MARK), false);
  const stacked = messageView(message({ text: "Z" + cp(0x0301).repeat(60) }));
  assert.deepEqual([stacked.textCut, stacked.tidied], [false, "This page tidied the text (stacked marks removed or lines joined): it is not exactly as typed."]);
  assert.match(messageView(message({ text: Array.from({ length: 12 }, () => "x").join("\n") })).tidied, /lines joined/);
  assert.equal(messageView(message({ senderName: "n".repeat(200) })).tidied, "This page shortened the name: it is not exactly as typed.");
  assert.equal(packetMessage({ channel: "Public", text: "x".repeat(TEXT_MAX + 1), senderName: "A", sentAt: "", corroboratedBy: 1 }).textCut, true);
  assert.match(NAMES_NOTE, /shown as typed, unless a message says this page shortened or tidied it/);
  assert.deepEqual(CUT_NOTE, { label: "cut here", more: ": the rest of this text is not shown" });
});
