/**
 * Packets heard: the broadcast packets SIERRA's gateway radios recorded,
 * newest first, and for the one that is open, how far it went: the chain of
 * repeaters to each radio that heard it, which radios were listening and did
 * not, and which cannot be spoken for. Every word is decided in
 * `mesh-packets.ts`; this file reads the API and renders.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { stateUrl, type State as UrlState } from "../state";
import { fmt } from "../render";
import { GRID_API_ORIGIN } from "../client";
import { navigate, urlState } from "@sierragridteam/design-system/lib/app";
import { param } from "@sierragridteam/design-system/lib/url-state";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, closeLink, moreLink, propertyList, recordHeader, stat } from "@sierragridteam/design-system/lib/ui";
import { defineSelect, type SelectProps } from "@sierragridteam/design-system/lib/select";
import { defineLoadMore, type LoadMoreProps } from "@sierragridteam/design-system/lib/load-more";
import {
  ABOUT, PACKET_KINDS, copyView, hopSpread, hopsText, isPacketHash, kindWords, lastHops, linkRows, listCount, listEmpty, outOf, packetAnswer, packetDay,
  packetFailure, packetKey, packetRow, packetClock, reporting, sharedStart, showHeardBy,
  type Delivery, type Packet, type PacketDetail, type PacketKind, type Read, type Step,
} from "../mesh-packets";

const PAGE = 100;
/** A request reads a bounded stretch of the record and can come back empty with more behind it: follow it this many times before showing what there is. */
const EMPTY_PAGES = 5;
const selectionSchema = { packet: param.string(""), at: param.string("") };
type Selection = { packet: string; at: string };
type Opened = { state: "none" } | { state: "loading" } | { state: "ready"; value: PacketDetail } | { state: "failed"; error: unknown };
type Page = {
  packets: Packet[]; next: string; keptSince: string | null; loading: boolean; failed: boolean; loadingMore: boolean; pageError: string;
  delivery: Read<Delivery>; recentFrom: number; selected: Selection; opened: Opened; readAt: number; refreshing: boolean;
};

export async function mount(ctx: Context) {
  defineSelect(); defineLoadMore();
  const { state, client, $, signal } = ctx;
  const kind = (state.packetKind || "") as PacketKind | "";
  const store = createStore<Page>({
    packets: [], next: "", keptSince: null, loading: true, failed: false, loadingMore: false, pageError: "",
    delivery: { state: "loading" }, recentFrom: NaN, selected: { packet: state.packet || "", at: state.packetAt || "" }, opened: { state: "none" }, readAt: 0, refreshing: false,
  });
  const link = (patch: Partial<UrlState>) => stateUrl({ ...state, ...patch });
  const nodeReport = (id: string) => stateUrl({ ...state, topic: "events", layer: "MESH", eventStatus: "current", record: id, revision: "", autoSelect: true, timeExplicit: false });

  // ---- The list ----
  let next = "";
  /** One page of the record, following pages that came back empty because the request had read its fill. */
  async function readPage(before: string) {
    let cursor = before, last;
    for (let i = 0; i < EMPTY_PAGES; i++) {
      last = await data(client.listMeshPackets({ limit: PAGE, ...(kind ? { kind } : {}), ...(cursor ? { before: cursor } : {}) }, { signal }));
      if (last.packets.length || !last.truncated || !last.nextBefore) break;
      cursor = last.nextBefore;
    }
    return last!;
  }
  async function loadFirst() {
    const page = await readPage("");
    if (signal.aborted) return;
    const had = store.get().packets, fresh = page.packets as Packet[];
    const seen = new Set(had.map(packetKey));
    // A refresh joins the list already read when the two overlap. When they do not (more new packets
    // than a page holds), the old list would follow a gap, so the new page replaces it.
    const joins = fresh.some((p) => seen.has(packetKey(p))) || !page.truncated;
    if (had.length && joins) {
      const byKey = new Map([...had, ...fresh].map((p) => [packetKey(p), p]));
      store.set({ packets: [...byKey.values()].sort(newestFirst), keptSince: page.keptSince, readAt: Date.now() });
    } else {
      next = page.truncated ? page.nextBefore : "";
      store.set({ packets: fresh, next, keptSince: page.keptSince, readAt: Date.now() });
    }
  }
  const newestFirst = (a: Packet, b: Packet) => Date.parse(b.firstHeardAt) - Date.parse(a.firstHeardAt) || a.hash.localeCompare(b.hash);
  async function loadMore() {
    if (store.get().loadingMore || !next) return;
    store.set({ loadingMore: true, pageError: "" });
    try {
      const page = await readPage(next);
      if (signal.aborted) return;
      next = page.truncated ? page.nextBefore : "";
      const byKey = new Map([...store.get().packets, ...(page.packets as Packet[])].map((p) => [packetKey(p), p]));
      store.set({ packets: [...byKey.values()].sort(newestFirst), next, keptSince: page.keptSince });
    } catch { if (!signal.aborted) store.set({ pageError: "Older packets could not be read. The ones above are kept; try again." }); }
    finally { if (!signal.aborted) store.set({ loadingMore: false }); }
  }
  async function loadDelivery() {
    try {
      const d = await data(client.getMeshDelivery({ bucket: "WINDOW" }, { signal }));
      if (!signal.aborted) store.set({ delivery: { state: "ready", value: d }, recentFrom: Date.parse(d.from) });
    } catch { if (!signal.aborted) store.set({ delivery: { state: "failed" } }); }
  }
  async function refresh() {
    if (store.get().refreshing) return;
    store.set({ refreshing: true });
    try { await Promise.all([loadFirst().then(() => store.set({ failed: false })), loadDelivery()]); }
    catch { if (!signal.aborted) store.set({ failed: true }); }
    finally { if (!signal.aborted) store.set({ refreshing: false }); }
  }

  // ---- The open packet ----
  let selection: ReturnType<typeof urlState<typeof selectionSchema>> | undefined, listScrollY = 0, run = 0;
  const wide = () => matchMedia("(min-width: 1100px)").matches;
  /**
   * Opening or closing a packet is a step the reader took, so it gets its own
   * history entry without a navigation: the list is not read again. Back and
   * Forward go through the router, which mounts the page from the URL.
   */
  function select(to: Selection) {
    if (!selection) return void navigate(link({ packet: to.packet, packetAt: to.at }));
    const now = selection.get();
    if (to.packet === now.packet && to.at === now.at) return;
    if (!now.packet) listScrollY = scrollY;
    const url = selection.href(to);
    if (url !== location.pathname + location.search)
      history.pushState({ ...(history.state ?? {}), index: (Number(history.state?.index) || 0) + 1, scrollX, scrollY }, "", url);
    selection.set(to);
  }
  async function open(to: Selection, byReader: boolean) {
    const mine = ++run;
    // A hand-edited address is checked again here: only a well-formed id is asked for.
    const packet = isPacketHash(to.packet) ? to.packet : "";
    Object.assign(state, { packet, packetAt: packet ? to.at : "" });
    if (!packet) {
      store.set({ selected: { packet: "", at: "" }, opened: { state: "none" } });
      if (byReader && !wide()) scrollTo({ top: listScrollY, behavior: "instant" });
      return;
    }
    store.set({ selected: { packet, at: to.at }, opened: { state: "loading" } });
    // The open packet's title takes the focus, so a keyboard or screen reader lands on the answer.
    // It is a new element once the packet has loaded, so it is focused again then, unless the reader has moved on.
    const focusTitle = () => requestAnimationFrame(() => {
      if (signal.aborted || mine !== run || !byReader) return;
      const title = $("packet-detail").querySelector<HTMLElement>(".record-header__title");
      if (document.activeElement === document.body || $("packet-detail").contains(document.activeElement) || document.activeElement?.classList.contains("packet-row")) title?.focus({ preventScroll: true });
    });
    if (byReader && !wide()) queueMicrotask(() => $("packet-detail").scrollIntoView({ block: "start" }));
    focusTitle();
    try {
      const detail = await data(client.getMeshPacket(packet, to.at ? { at: to.at } : {}, { signal }));
      if (signal.aborted || mine !== run) return;
      store.set({ opened: { state: "ready", value: detail as PacketDetail } });
    } catch (error) { if (!signal.aborted && mine === run) store.set({ opened: { state: "failed", error } }); }
    focusTitle();
  }

  // ---- The page ----
  const kindOptions = [{ value: "", label: "Every kind", short: "Every kind" }, ...PACKET_KINDS.map((k) => ({ value: k, label: kindWords(k).label + "s", short: kindWords(k).label + "s" }))];
  region($("content"), store, (s) => {
    const rep = reporting(s.delivery, Date.now());
    const heardBy = showHeardBy(s.packets, rep.radios.length);
    const listState = { loading: s.loading, failed: s.failed, packets: s.packets, more: !!s.next, kind, keptSince: s.keptSince, stream: rep.state };
    const spread = hopSpread(s.packets);
    const open = !!s.selected.packet;
    let day = "";
    return html`
      ${pageHero({ kicker: "SIERRA mesh · Ebbetts Pass", title: "Packets heard", lead: ABOUT.what })}
      <p class="packets-about">${ABOUT.not}</p>
      ${rep.warning ? html`<div class="packets-warning">${callout(rep.warning, { tone: "brass", title: "The record is not current" })}</div>` : nothing}
      <div class="stats stats--compact packets-stats">
        ${stat({ label: "Gateway radios reporting", value: rep.value, sub: rep.sub })}
        ${stat({ label: "Hops to reach a gateway", value: spread ? `${spread.median} typical` : s.loading && !s.failed ? "…" : "—",
          sub: spread ? `From ${spread.min} to ${spread.max} in the ${spread.count.toLocaleString("en-US")} listed. A hop is one repeater passing a packet on` : s.failed && !s.packets.length ? "Not known: the packet record could not be read" : s.loading ? "Reading the packet record" : "No repeated packet in the list" })}
      </div>
      <div class=${`report-browser packets-browser${open ? " has-selection" : ""}`}>
        <section class="browser-results" aria-label="Packets">
          <form class="browser-filters" aria-label="Filter packets" @submit=${(event: Event) => event.preventDefault()}>
            <div class="filter-bar packets-filter">
              <sierra-select .props=${{ id: "packet-kind", value: kind, variant: "filter", label: "Kind", prefix: kind ? undefined : "Kind", applied: !!kind, options: kindOptions } satisfies SelectProps}
                @change=${(event: Event) => void navigate(link({ packetKind: ((event.currentTarget as { value?: string }).value || "") as PacketKind | "" }))}></sierra-select>
            </div>
          </form>
          <h2 class="sr-only">Packets, newest first</h2>
          <div class="browser-count">
            <p id="packet-count" class="meta" role="status">${listCount(listState)}</p>
            ${s.readAt ? html`<button type="button" class="filter-reset" ?disabled=${s.refreshing} @click=${() => void refresh()}>${s.refreshing ? "Reading…" : "Check for newer"}</button>` : nothing}
          </div>
          ${s.loading && !s.packets.length ? html`<div aria-hidden="true">${[0, 1, 2, 3, 4, 5].map(() => html`<div class="skeleton skeleton--row"></div>`)}</div>` : nothing}
          ${s.packets.length ? html`
            <div class=${`packet-list${heardBy ? " packet-list--heard" : ""}`}>
              <div class="packet-list__head" aria-hidden="true"><span>Heard (PT)</span><span>Kind</span><span>Hops</span>${heardBy ? html`<span class="packet-col--heard">Heard by</span>` : nothing}<span class="packet-col--id">Packet id</span></div>
              <ol id="packet-rows" class="packet-rows">${repeat(s.packets, packetKey, (p) => {
                const row = packetRow(p, outOf(p, rep.radios.length, s.recentFrom));
                const heading = row.day !== day ? ((day = row.day), html`<li class="packet-day"><h3 class="browser-day">${row.day}</h3></li>`) : nothing;
                const current = p.hash === s.selected.packet && (!s.selected.at || s.selected.at === p.firstHeardAt);
                return html`${heading}<li><a class=${`packet-row${current ? " is-selected" : ""}`} href=${link({ packet: p.hash, packetAt: p.firstHeardAt })} aria-current=${current ? "true" : "false"}
                  @click=${(event: MouseEvent) => { if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); select({ packet: p.hash, at: p.firstHeardAt }); }}>
                  <time class="packet-row__time" datetime=${p.firstHeardAt}>${row.time}<span class="sr-only"> PT, </span></time>
                  <span class="packet-row__kind">${row.kind}<span class="sr-only">, </span></span>
                  <span class="packet-row__hops">${row.hops}<span class="sr-only">, </span></span>
                  ${heardBy ? html`<span class="packet-col--heard"><span class="packet-row__by">Heard by </span>${row.heard}</span>` : html`<span class="sr-only">heard by ${row.heard}</span>`}
                  <code class="packet-col--id"><span class="sr-only">, packet id </span>${p.hash}</code>
                </a></li>`;
              })}</ol>
            </div>` : nothing}
          ${s.failed && !s.packets.length ? callout(html`<p>Nothing here says what was or was not heard.</p><button class="btn btn--outline" data-retry>Try again</button>`, { tone: "brass" })
            : s.failed ? html`<p class="meta" role="status">Newer packets could not be read; the list is as of ${fmt(s.readAt)}.</p>` : nothing}
          ${!s.loading && !s.failed && !s.packets.length ? (() => { const empty = listEmpty(listState); return html`<div class="browser-empty"><h2>${empty.title}</h2><p>${empty.text}</p>${kind ? moreLink(link({ packetKind: "" }), "Show every kind") : nothing}</div>`; })() : nothing}
          ${!s.loading && (s.packets.length || s.next) ? html`<sierra-load-more class="browser-pagination" .props=${{
            hasMore: !!s.next, loading: s.loadingMore, error: s.pageError || undefined, label: "Load older packets",
            endLabel: s.packets.length ? "That is every packet on record: older ones have been removed." : "",
          } satisfies LoadMoreProps} @load-more=${() => void loadMore()}></sierra-load-more>` : nothing}
        </section>
        <section id="packet-detail" class="browser-selection packet-detail" aria-label=${open ? "Selected packet" : "How to read a packet"}>
          ${open ? detailView(s) : howTo()}
        </section>
      </div>
      <p class="meta packets-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. The list does not refresh by itself: packets arrive every few seconds and the rows would move under you.` : s.failed ? "" : "Reading the record…"} What the gateway radios heard is not everything that was sent.</p>`;
  }, { signal });

  function detailView(s: Page) {
    const close = closeLink(link({ packet: "", packetAt: "" }), { label: "Close this packet", onClose: () => select({ packet: "", at: "" }) });
    if (s.opened.state === "failed") {
      const failure = packetFailure(s.opened.error);
      return html`${recordHeader({ kicker: "Packet", title: failure.title, actions: close })}
        <p>${failure.text}</p>
        <p class="meta">Packet id <code>${s.selected.packet}</code></p>
        ${failure.missing ? nothing : html`<p><button type="button" class="btn btn--outline" @click=${() => void open(s.selected, false)}>Try again</button></p>`}`;
    }
    if (s.opened.state !== "ready")
      return html`${recordHeader({ kicker: "Packet", title: "Reading this packet…", actions: close })}<div aria-hidden="true"><div class="skeleton skeleton--row"></div><div class="skeleton skeleton--row"></div><div class="skeleton skeleton--row"></div></div>`;
    const d = s.opened.value, p = d.packet, words = kindWords(p.kind), answer = packetAnswer(d);
    const copies = d.copies.map((c) => copyView(c, p)), last = lastHops(d), links = linkRows(d), shared = sharedStart(d);
    const json = `${GRID_API_ORIGIN}/api/v1/mesh/packets/${p.hash}?at=${encodeURIComponent(p.firstHeardAt)}`;
    return html`
      ${recordHeader({ kicker: "How far it went", title: answer.title, subtitle: `${words.label} · first heard ${packetDay(p.firstHeardAt)}, ${packetClock(p.firstHeardAt)} PT`, actions: close })}
      <div class="packet-answer">${answer.lines.map((line) => html`<p>${line}</p>`)}</div>

      <section class="report-section" aria-labelledby="packet-paths">
        <h3 id="packet-paths">${copies.length > 1 ? "The way to each radio" : "The way it came"}</h3>
        ${copies.some((c) => c.steps.some((step) => step.role === "repeater" && !step.named)) ? html`<p class="meta packet-key">Each numbered box is a repeater, shown as the first characters of its key that the packet carries. “1 of 4” means four nodes on record share them: it is one of those, and which one cannot be told.</p>` : nothing}
        ${copies.map((c, i) => html`<article class="packet-copy" aria-labelledby=${`packet-copy-${i}`}>
          <h4 id=${`packet-copy-${i}`} class="packet-copy__name"><a href=${nodeReport(c.radio.id)}>${c.radio.name}</a>
            ${badge(d.copies[i].hops === null ? "Not repeated" : hopsText(d.copies[i].hops), { tone: "ok", dot: false })}${d.copies[i].late ? badge("Late", { tone: "elevated" }) : nothing}</h4>
          <p class="sr-only">${c.sentence}</p>
          <ol class="packet-path" aria-hidden="true">${c.steps.map(stepView)}</ol>
          ${propertyList({ label: `${c.radio.name}'s record of the packet`, items: [
            { label: "Heard at", value: c.heard },
            { label: "Signal of the last hop", value: c.signal ? html`${c.signal}<span class="packet-gloss">How clearly this radio received the copy from the last repeater (SNR: above the noise; RSSI: strength). It says nothing of the hops before.</span>` : undefined },
          ] })}
          ${c.notes.map((note) => html`<p class="meta">${note}</p>`)}
        </article>`)}
        ${shared ? html`<p>${shared}</p>` : nothing}
      </section>

      <section class="report-section" aria-labelledby="packet-others">
        <h3 id="packet-others">Other gateway radios</h3>
        ${d.notHeard.length || d.unknown.length ? html`<ul class="packet-radios">
          ${d.notHeard.map((r) => html`<li>${badge("Did not hear it", { tone: "elevated" })}<a href=${nodeReport(r.id)}>${r.name}</a><span class="meta">Listening through that minute, and recorded no copy in the ten minutes after.</span></li>`)}
          ${d.unknown.map((r) => html`<li class="packet-radios__unknown">${badge("Unknown", { tone: "muted", dot: false })}<a href=${nodeReport(r.id)}>${r.name}</a><span class="meta">Not listening then, or with a gap in its record. Nothing can be said: this is not a miss.</span></li>`)}
        </ul>` : html`<p class="meta">No other gateway radio was on record around that time, so nothing says where this packet did not reach.</p>`}
      </section>

      ${last.length ? html`<section class="report-section" aria-labelledby="packet-links">
        <h3 id="packet-links">Radio links it shows</h3>
        <p class="meta">The last hop of each copy is a repeater a gateway radio heard directly: a working link at that moment.</p>
        <ul class="packet-lasthops">${last.map((l) => html`<li><strong>${l.radio}</strong> received it from ${l.from.length === 1 ? l.from[0].text : html`${l.from.length} repeaters:<ul>${l.from.map((f) => html`<li>${f.text}${f.copies > 1 ? ` (${f.copies} copies)` : ""}</li>`)}</ul>`}</li>`)}</ul>
        <details class="report-older packet-hops"><summary>Every hop recorded (${links.length})</summary>
          <div class="table-scroll"><table class="table packet-hops__table"><caption class="sr-only">Hops the recorded copies show, most seen first</caption>
            <thead><tr><th scope="col">Passed on by</th><th scope="col">Taken by</th><th scope="col">Copies</th></tr></thead>
            <tbody>${links.map((l) => html`<tr><td>${l.from}</td><td>${l.to}${l.note ? html`<span class="packet-gloss">${l.note}</span>` : nothing}</td><td>${l.copies}</td></tr>`)}</tbody>
          </table></div>
        </details>
      </section>` : nothing}

      <section class="report-section" aria-labelledby="packet-facts">
        <h3 id="packet-facts">The packet</h3>
        ${propertyList({ label: "The packet", items: [
          { label: "Kind", value: html`${words.label}<span class="packet-gloss">${words.gloss}</span>` },
          { label: "How it was sent", value: p.route === "FLOOD" ? html`Flooded<span class="packet-gloss">Every repeater that hears it passes it on once and adds itself to the path.</span>` : html`Not flooded<span class="packet-gloss">Heard without being passed on, so there are no hops to give.</span>` },
          ...(p.check ? [{ label: "Sent by", value: p.check.sender ? `${p.check.sender.name}, at ${packetClock(p.check.sentAt)} PT` : "A radio that is not listed" }] : [{ label: "Sent by", value: html`Not known<span class="packet-gloss">The record starts at the first repeater. Grid does not hold the sender and does not guess it.</span>` }]),
          { label: "Longest path recorded", value: p.maxHops === null ? undefined : hopsText(p.maxHops), missing: "No hops: not flooded" },
          { label: "Packet id", value: html`<code class="packet-id">${p.hash}</code><span class="packet-gloss">A fingerprint of the packet, the same at every radio that receives it. It is not its content.</span>` },
        ] })}
        <p class="meta"><a href=${json}>This packet as JSON</a></p>
      </section>`;
  }

  // ---- Start ----
  void loadDelivery();
  try { await loadFirst(); }
  catch { if (!signal.aborted) store.set({ failed: true }); }
  if (signal.aborted) return;
  store.set({ loading: false });
  const savedY = Number(history.state?.scrollY) || 0;
  if (savedY > 0 && scrollY < savedY - 4) requestAnimationFrame(() => { if (!signal.aborted) scrollTo({ top: savedY, behavior: "instant" }); });
  selection = urlState(selectionSchema, { signal });
  selection.subscribe((to) => { void open(to, true); }, { signal });
  await open(selection.get(), false);
}

/** Beside the list on a wide screen while no packet is open: what opening one shows, in the path's own boxes. */
function howTo() {
  const example: Step[] = [{ role: "sender", label: "Sender", note: "not known", known: false }, { role: "repeater", n: 1, label: "7b", note: "1 of 4", named: false }, { role: "repeater", n: 2, label: "c0", note: "1 of 9", named: false }, { role: "receiver", label: "Gateway radio", note: "heard it" }];
  return html`<div class="packet-how">
    <h2>Choose a packet to see how far it went</h2>
    <p>Its path is drawn like this, from the sender to each gateway radio that heard it:</p>
    <ol class="packet-path" aria-hidden="true">${example.map(stepView)}</ol>
    <p>Each box between the two ends is a <strong>hop</strong>: a repeater that passed the packet on. A repeater stamps the packet with only the first characters of its key, such as <code>7b</code>. “1 of 4” means four nodes on record share those characters, so the repeater is one of them and is not named.</p>
    <p>Under the path: the gateway radios that were listening and did not hear it, kept apart from those that cannot be spoken for.</p>
  </div>`;
}

/** One box of a path: the sender, a repeater, or the radio that heard it. */
function stepView(step: Step) {
  const cls = step.role === "sender" ? `packet-step packet-step--sender${step.known ? " is-known" : ""}` : step.role === "receiver" ? "packet-step packet-step--receiver" : `packet-step${step.named ? " is-named" : ""}`;
  return html`<li class=${cls}>
    ${step.role === "repeater" ? html`<span class="packet-step__n">${step.n}</span>` : nothing}
    <span class="packet-step__label">${step.label}</span>
    <span class="packet-step__note">${step.note}</span>
  </li>`;
}
