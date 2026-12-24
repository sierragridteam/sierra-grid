/** Pieces more than one Mesh page draws: a radio's week, a row in a list of packets. The words come from the models. */
import { html, nothing } from "@sierragridteam/design-system/lib/template";
import { feedItem, heatmap, moreLink } from "@sierragridteam/design-system/lib/ui";
import { packetClock, packetDay, hopsText, mostHopsText, kindWords, type Packet } from "./mesh-packets";
import { packetMessage, nameText, CUT_NOTE } from "./mesh-messages";
import { hoursText, weekGrid, type Rhythm } from "./mesh-rhythm";
import { packetsUrl, stateUrl, changeView, type State } from "./state";

/** Three hours to a cell on a phone, where an hour's would be too small to press. */
const NARROW = 3;
/** All the packets the gateways heard in the hour (on a phone, the hours) of a selected cell. Not one radio's: the service cannot be asked for those. */
export const packetsThen = (state: State, from: number, to: number) => moreLink(packetsUrl(state, from, to), to - from > 3_600_000 ? "All packets heard in these hours" : "All packets heard this hour");

/**
 * Seven days, a row a day and a column an hour. On Packets heard a cell picks
 * the period the list under it shows, so it is a link. With `onSelect` it is
 * read in place instead: one radio's hour, which no list of packets answers.
 */
export function weekHeat(p: { label: string; hours: number[]; rhythm: Rhythm; unit: string; decimals?: number; state: State; narrow?: boolean; selectedFrom?: number; onSelect?: (from: number | undefined) => void; packets?: boolean }) {
  const size = p.narrow ? NARROW : 1, rows = weekGrid(p.hours, p.rhythm, size), two = (h: number) => `${String(h).padStart(2, "0")}:00`;
  let selected: { row: number; column: number } | undefined;
  if (p.selectedFrom !== undefined) rows.forEach((r, row) => r.hours.forEach((t, column) => { if (t !== undefined && t <= p.selectedFrom! && p.selectedFrom! < r.ends[column]!) selected = { row, column }; }));
  const from = selected && rows[selected.row].hours[selected.column], to = selected && rows[selected.row].ends[selected.column];
  return heatmap({
    label: p.label, summary: `${rows.length} days, Pacific time.${p.onSelect ? "" : " A cell opens the packets heard in it."}`,
    columns: Array.from({ length: 24 / size }, (_, c) => ({ label: `${two(c * size)} to ${two((c + 1) * size)} PT`, tick: (c * size) % 6 === 0 ? two(c * size) : undefined })),
    rows: rows.map((r) => ({ label: r.label, values: r.values, off: r.off, times: r.hours.map((t, i) => (t === undefined ? undefined : hoursText(t, r.ends[i]!))), hrefs: r.hours.map((t, i) => (t === undefined ? undefined : packetsUrl(p.state, t, r.ends[i]))) })),
    unit: p.unit, decimals: p.decimals ?? 0, color: "glacier", legend: ["quiet", "busy"], offLabel: "not listening", selected,
    readout: p.onSelect && {
      onSelect: (cell) => p.onSelect!(cell && rows[cell.row].ends[cell.column]! - 3_600_000),
      actions: p.packets && from !== undefined && to !== undefined && typeof rows[selected!.row].values[selected!.column] === "number" ? packetsThen(p.state, from, to) : nothing,
    },
  });
}

/**
 * Sent on a channel, and its content not given: what the radios relayed was
 * encrypted. The packet, its kind, time and path are in the open and listed.
 */
export const isEncrypted = (p: Packet) => (p.kind === "CHANNEL_TEXT" || p.kind === "CHANNEL_DATA") && !p.message;

const packetUrl = (p: Packet, state: State) => stateUrl({ ...(state.topic === "packets" ? state : changeView({ ...state, timeExplicit: false }, "packets")), node: "", compare: "", packet: p.hash, packetAt: p.firstHeardAt });
/** How far it came: the first copy's hops, as the open packet leads with; else only the most any copy took is known. */
const packetHops = (p: Packet) => (typeof p.firstHops === "number" ? hopsText(p.firstHops) : mostHopsText(p.maxHops).short);
/** One of a node's announcements on that node's own page: when, and how far it came. Whose it is, the page has said. */
export const announcementItem = (p: Packet, state: State) =>
  feedItem({ dense: true, level: 3, title: `${packetDay(p.firstHeardAt)} ${packetClock(p.firstHeardAt)}`, href: packetUrl(p, state), trailing: typeof p.firstHops !== "number" && p.maxHops ? mostHopsText(p.maxHops).full : packetHops(p) });

/** One packet in a list: who, or what was said; the kind only when there is nothing better to say. */
export function packetItem(p: Packet, state: State, o: { selected?: boolean; onSelect?: () => void; level?: 3 | 4 } = {}) {
  const said = packetMessage(p.message), from = nameText(p.sender?.name) || nameText(p.check?.sender?.name), words = kindWords(p.kind);
  const title = said ? html`<bdi>${said.sender}</bdi> <span class="text-cut" dir="ltr">as typed</span>` : from ? html`<bdi>${from}</bdi>` : words.label;
  const under = said
    ? html`<p class="feed-item__place packet-said" dir="auto"><bdi>${said.text}</bdi>${said.textCut ? html` <span class="text-cut" dir="ltr">${CUT_NOTE.label}</span>` : nothing}</p>`
    : from ? html`<p class="feed-item__place">${words.label}</p>` : isEncrypted(p) ? html`<p class="feed-item__place">Encrypted</p>` : nothing;
  return feedItem({ dense: true, level: o.level ?? 3, title, time: packetClock(p.firstHeardAt), timeAt: p.firstHeardAt, selected: o.selected, onSelect: o.onSelect,
    href: packetUrl(p, state), trailing: packetHops(p) }, under);
}
