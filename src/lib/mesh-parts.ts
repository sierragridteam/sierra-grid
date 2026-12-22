/** Pieces more than one Mesh page draws: a radio's week, a row in a list of packets. The words come from the models. */
import { html, nothing } from "@sierragridteam/design-system/lib/template";
import { feedItem, heatmap } from "@sierragridteam/design-system/lib/ui";
import { packetClock, hopsText, mostHopsText, kindWords, type Packet } from "./mesh-packets";
import { packetMessage, nameText, CUT_NOTE } from "./mesh-messages";
import { weekGrid, type Rhythm } from "./mesh-rhythm";
import { packetsUrl, stateUrl, changeView, type State } from "./state";

/** Three hours to a cell on a phone, where an hour's would be too small to press. */
const NARROW = 3;
/** Seven days, a row a day and a column an hour. Each cell opens the packets the gateways heard in it. */
export function weekHeat(p: { label: string; hours: number[]; rhythm: Rhythm; unit: string; decimals?: number; state: State; narrow?: boolean; selectedFrom?: number }) {
  const size = p.narrow ? NARROW : 1, rows = weekGrid(p.hours, p.rhythm, size), two = (h: number) => `${String(h).padStart(2, "0")}:00`;
  let selected: { row: number; column: number } | undefined;
  if (p.selectedFrom !== undefined) rows.forEach((r, row) => r.hours.forEach((t, column) => { if (t !== undefined && t <= p.selectedFrom! && p.selectedFrom! < r.ends[column]!) selected = { row, column }; }));
  return heatmap({
    label: p.label, summary: `${rows.length} days, Pacific time. A cell opens the packets heard in it.`,
    columns: Array.from({ length: 24 / size }, (_, c) => ({ label: `${two(c * size)} to ${two((c + 1) * size)} PT`, tick: (c * size) % 6 === 0 ? two(c * size) : undefined })),
    rows: rows.map((r) => ({ label: r.label, values: r.values, off: r.off, hrefs: r.hours.map((t, i) => (t === undefined ? undefined : packetsUrl(p.state, t, r.ends[i]))) })),
    unit: p.unit, decimals: p.decimals ?? 0, color: "glacier", legend: ["quiet", "busy"], offLabel: "not listening", selected,
  });
}

/** A packet somebody can read something in: a public message, or one that names who sent it. */
/**
 * A message on a channel the Grid does not publish: it was written for the
 * people who hold that channel's key. Lists leave these out until asked.
 */
export const isPrivate = (p: Packet) => p.kind === "CHANNEL_TEXT" && !p.message;
export const readable = (p: Packet) => !!(p.message || nameText(p.sender?.name) || nameText(p.check?.sender?.name));

/** One packet in a list: who, or what was said; the kind only when there is nothing better to say. */
export function packetItem(p: Packet, state: State, o: { selected?: boolean; onSelect?: () => void; level?: 3 | 4 } = {}) {
  const said = packetMessage(p.message), from = nameText(p.sender?.name) || nameText(p.check?.sender?.name), words = kindWords(p.kind);
  const title = said ? html`<bdi>${said.sender}</bdi>` : from ? html`<bdi>${from}</bdi>` : isPrivate(p) ? "Private message" : words.label;
  const under = said
    ? html`<p class="feed-item__place packet-said" dir="auto"><bdi>${said.text}</bdi>${said.textCut ? html` <span class="text-cut" dir="ltr">${CUT_NOTE.label}</span>` : nothing}</p>`
    : from ? html`<p class="feed-item__place">${words.label}</p>` : nothing;
  // The first copy's hops, as the open packet leads with; else only the most any copy took is known.
  const first = p.firstHops, most = mostHopsText(p.maxHops).short;
  return feedItem({ dense: true, level: o.level ?? 3, title, time: packetClock(p.firstHeardAt), timeAt: p.firstHeardAt, selected: o.selected, onSelect: o.onSelect,
    href: stateUrl({ ...(state.topic === "packets" ? state : changeView({ ...state, timeExplicit: false }, "packets")), node: "", compare: "", packet: p.hash, packetAt: p.firstHeardAt }),
    trailing: typeof first === "number" ? (first === 0 ? "Direct" : hopsText(first)) : most }, under);
}
