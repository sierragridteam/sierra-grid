/**
 * Packets heard: the broadcast packets SIERRA's gateway radios recorded,
 * newest first, and for the one that is open, how it reached them: the chain
 * of repeaters to each radio that heard it, which radios were listening and did
 * not, and which cannot be spoken for. Every word is decided in
 * `mesh-packets.ts`; this file reads the API and renders.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { changeView, stateUrl, type State as UrlState } from "../state";
import { fmt } from "../render";
import { GRID_API_ORIGIN } from "../client";
import { packetMessage, CUT_NOTE, nameText } from "../mesh-messages";
import { navigate, urlState } from "@sierragridteam/design-system/lib/app";
import { param } from "@sierragridteam/design-system/lib/url-state";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { autoLoad, isShown } from "../auto-load";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, closeLink, moreLink, propertyList, recordHeader, stat } from "@sierragridteam/design-system/lib/ui";
import { defineSelect, type SelectProps } from "@sierragridteam/design-system/lib/select";
import { defineLoadMore, type LoadMoreProps } from "@sierragridteam/design-system/lib/load-more";
import {
  ABOUT, PACKET_KINDS, copyView, hopSummary, hopsText, isPacketHash, kindWords, lastHops, linkRows, listCount, listEmpty, listEnd, outOf, packetAnswer, packetDay,
  packetFailure, packetKey, packetRow, packetClock, prefixKey, reporting, sharedStart, showHeardBy,
  type Delivery, type ListState, type Packet, type PacketDetail, type PacketKind, type Read, type Step,
} from "../mesh-packets";

const PAGE = 100;
/**
 * A request reads a bounded stretch of the record and can come back empty with
 * more behind it. That many are followed for one step (the first read, a
 * scroll, a click); then the page stops and the reader decides whether to
 * keep looking, so a filter that matches nothing cannot read without end.
 */
const EMPTY_PAGES = 5;
/**
 * The whole kept record is asked for, not the service's default of the last
 * 24 hours: more days than it keeps, which it moves up to where the record
 * starts and names in its answer (`from`). What the page says is "all" or
 * "none" is said of that answered start.
 */
const WINDOW_DAYS = 8;
const selectionSchema = { packet: param.string(""), at: param.string("") };
type Selection = { packet: string; at: string };
type Opened = { state: "none" } | { state: "loading" } | { state: "ready"; value: PacketDetail } | { state: "failed"; error: unknown };
type Page = {
  packets: Packet[]; next: string; from: string | null; stalled: boolean; paused: boolean; loading: boolean; failed: boolean; loadingMore: boolean; pageError: string;
  delivery: Read<Delivery>; recentFrom: number; selected: Selection; opened: Opened; readAt: number; refreshing: boolean;
};

export async function mount(ctx: Context) {
  defineSelect(); defineLoadMore();
  const { state, client, $, signal } = ctx;
  const kind = (state.packetKind || "") as PacketKind | "";
  const store = createStore<Page>({
    packets: [], next: "", from: null, stalled: false, paused: false, loading: true, failed: false, loadingMore: false, pageError: "",
    delivery: { state: "loading" }, recentFrom: NaN, selected: { packet: state.packet || "", at: state.packetAt || "" }, opened: { state: "none" }, readAt: 0, refreshing: false,
  });
  const link = (patch: Partial<UrlState>) => stateUrl({ ...state, ...patch });
  const nodeReport = (id: string) => stateUrl({ ...state, topic: "events", layer: "MESH", eventStatus: "current", record: id, revision: "", autoSelect: true, timeExplicit: false });

  // ---- The list ----
  const windowFrom = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  // `next` is the cursor of the list on screen. `list` counts the lists there have been: a refresh that
  // replaces the list starts another, and an older page still in flight for the one before is dropped.
  let next = "", list = 0;
  /** One step through the record: a page, or up to EMPTY_PAGES of them while they come back empty with more behind. */
  async function readPage(before: string) {
    let cursor = before, last;
    for (let i = 0; i < EMPTY_PAGES; i++) {
      last = await data(client.listMeshPackets({ from: windowFrom, limit: PAGE, ...(kind ? { kind } : {}), ...(cursor ? { before: cursor } : {}) }, { signal }));
      if (last.packets.length || !last.truncated || !last.nextBefore) break;
      cursor = last.nextBefore;
    }
    return last!;
  }
  const cursorOf = (page: { truncated: boolean; nextBefore: string }) => (page.truncated ? page.nextBefore : "");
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
      store.set({ packets: [...byKey.values()].sort(newestFirst), from: page.from, readAt: Date.now() });
    } else {
      list++;
      next = cursorOf(page);
      // Nothing found and more behind: the step's bound was reached, and going on is the reader's choice.
      store.set({ packets: fresh, next, from: page.from, stalled: !fresh.length && !!next, loadingMore: false, pageError: "", readAt: Date.now() });
    }
  }
  const newestFirst = (a: Packet, b: Packet) => Date.parse(b.firstHeardAt) - Date.parse(a.firstHeardAt) || a.hash.localeCompare(b.hash);
  const auto = autoLoad();
  addEventListener("scroll", () => { if (auto.scrolled()) store.set({ paused: false }); }, { capture: true, passive: true, signal });
  async function loadMore(manual: boolean) {
    const now = store.get();
    // A step that found nothing is not repeated by scrolling: only a click goes further back.
    if (now.loadingMore || !next || (now.stalled && !manual)) return;
    // Nor is anything read by itself while the list is not shown (a phone with a packet open), or past the bound.
    if (!auto.take(manual, isShown(ctx.root.querySelector(".browser-results")))) return;
    const mine = list;
    store.set({ loadingMore: true, pageError: "", paused: auto.spent });
    try {
      const page = await readPage(next);
      if (signal.aborted || mine !== list) return;
      next = cursorOf(page);
      const byKey = new Map([...store.get().packets, ...(page.packets as Packet[])].map((p) => [packetKey(p), p]));
      store.set({ packets: [...byKey.values()].sort(newestFirst), next, from: page.from, stalled: !page.packets.length && !!next });
    } catch { if (!signal.aborted && mine === list) store.set({ pageError: "Older packets could not be read. The ones above are kept; try again." }); }
    finally { if (!signal.aborted && mine === list) store.set({ loadingMore: false }); }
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
      const was = store.get().selected;
      store.set({ selected: { packet: "", at: "" }, opened: { state: "none" } });
      if (!byReader) return;
      if (!wide()) scrollTo({ top: listScrollY, behavior: "instant" });
      // Closing puts the reader back where they came from: the packet's row, or the list's heading when the row is no longer listed.
      requestAnimationFrame(() => {
        if (signal.aborted || mine !== run) return;
        const rows = [...ctx.root.querySelectorAll<HTMLElement>(".packet-row")];
        const row = rows.find((r) => r.dataset.packet === was.packet && (!was.at || r.dataset.at === was.at)) ?? rows.find((r) => r.dataset.packet === was.packet);
        (row ?? ctx.root.querySelector<HTMLElement>("#packet-list-heading"))?.focus({ preventScroll: true });
      });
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
  const kindOptions = [{ value: "", label: "Every kind", short: "Every kind" }, ...PACKET_KINDS.map((k) => ({ value: k, label: kindWords(k).filter, short: kindWords(k).filter }))];
  region($("content"), store, (s) => {
    const rep = reporting(s.delivery, Date.now());
    const heardBy = showHeardBy(s.packets, rep.radios.length);
    const listState: ListState = { loading: s.loading, failed: s.failed, packets: s.packets, more: !!s.next, kind, from: s.from, stream: rep.state };
    const hops = hopSummary(s.packets, s);
    const open = !!s.selected.packet;
    let day = "";
    return html`
      ${pageHero({ kicker: "SIERRA mesh · Ebbetts Pass", title: "Packets heard", lead: ABOUT })}
      ${rep.warning ? html`<div class="packets-warning">${callout(rep.warning, { tone: "brass", title: "The record is not current" })}</div>` : nothing}
      <div class="stats stats--compact packets-stats">
        ${stat({ label: "Gateway radios reporting", value: rep.value, sub: rep.sub })}
        ${stat({ label: "Longest recorded path", value: hops.value, sub: hops.sub })}
      </div>
      <p class="meta packets-summary">${rep.line}${hops.line ? ` ${hops.line}` : ""}</p>
      <div class=${`report-browser packets-browser${open ? " has-selection" : ""}`}>
        <section class="browser-results" aria-label="Packets">
          <form class="browser-filters" aria-label="Filter packets" @submit=${(event: Event) => event.preventDefault()}>
            <div class="filter-bar packets-filter">
              <sierra-select .props=${{ id: "packet-kind", value: kind, variant: "filter", label: "Kind", prefix: kind ? undefined : "Kind", applied: !!kind, options: kindOptions } satisfies SelectProps}
                @change=${(event: Event) => void navigate(link({ packetKind: ((event.currentTarget as { value?: string }).value || "") as PacketKind | "" }))}></sierra-select>
            </div>
          </form>
          <h2 id="packet-list-heading" class="sr-only" tabindex="-1">Packets, newest first</h2>
          <div class="browser-count">
            <p id="packet-count" class="meta" role="status">${listCount(listState)}</p>
            ${s.readAt ? html`<button type="button" class="filter-reset" ?disabled=${s.refreshing || s.loadingMore} @click=${() => void refresh()}>${s.refreshing ? "Reading…" : "Check for newer"}</button>` : nothing}
          </div>
          ${s.loading && !s.packets.length ? html`<div aria-hidden="true">${[0, 1, 2, 3, 4, 5].map(() => html`<div class="skeleton skeleton--row"></div>`)}</div>` : nothing}
          ${s.packets.length ? html`
            <div class=${`packet-list${heardBy ? " packet-list--heard" : ""}`}>
              <div class="packet-list__head" aria-hidden="true"><span>Heard (PT)</span><span>Kind</span><span>Hops</span>${heardBy ? html`<span class="packet-col--heard">Heard by</span>` : nothing}<span class="packet-col--id">Packet id</span></div>
              <ol id="packet-rows" class="packet-rows">${repeat(s.packets, packetKey, (p) => {
                const row = packetRow(p, outOf(p, rep.radios.length, s.recentFrom));
                const heading = row.day !== day ? ((day = row.day), html`<li class="packet-day"><h3 class="browser-day">${row.day}</h3></li>`) : nothing;
                const said = packetMessage(p.message);
                const current = p.hash === s.selected.packet && (!s.selected.at || s.selected.at === p.firstHeardAt);
                return html`${heading}<li><a class=${`packet-row${current ? " is-selected" : ""}`} href=${link({ packet: p.hash, packetAt: p.firstHeardAt })} data-packet=${p.hash} data-at=${p.firstHeardAt} aria-current=${current ? "true" : "false"}
                  @click=${(event: MouseEvent) => { if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); select({ packet: p.hash, at: p.firstHeardAt }); }}>
                  <time class="packet-row__time" datetime=${p.firstHeardAt}>${row.time}<span class="sr-only"> PT, </span></time>
                  <span class="packet-row__kind">${row.kind}<span class="sr-only">, </span></span>
                  <span class="packet-row__hops" title=${`The most hops any recorded copy took: ${row.hopsFull}`}>${row.hops}<span class="sr-only">${/^up to/.test(row.hops) ? " hops" : ""}, </span></span>
                  ${heardBy ? html`<span class="packet-col--heard"><span class="packet-row__by">Heard by </span>${row.heard}</span>` : html`<span class="sr-only">heard by ${row.heard}</span>`}
                  <code class="packet-col--id"><span class="sr-only">, packet id </span>${p.hash}</code>
                  ${said ? html`<span class="packet-row__said"><span class="sr-only">, on ${said.channelName}, name as typed </span><bdi class="packet-row__sender">${said.sender}</bdi><span class="sr-only">: </span> <bdi class="packet-row__text">${said.text}</bdi>${said.textCut ? html`<span class="text-cut">${CUT_NOTE.label}<span class="sr-only">${CUT_NOTE.more}</span></span>` : nothing}</span>` : nothing}
                </a></li>`;
              })}</ol>
            </div>` : nothing}
          ${s.failed && !s.packets.length ? callout(html`<p>Nothing here says what was or was not heard.</p><button class="btn btn--outline" data-retry>Try again</button>`, { tone: "brass" })
            : s.failed ? html`<p class="meta" role="status">Newer packets could not be read; the list is as of ${fmt(s.readAt)}.</p>` : nothing}
          ${!s.loading && !s.failed && !s.packets.length ? (() => { const empty = listEmpty(listState); return html`<div class="browser-empty"><h2>${empty.title}</h2><p>${empty.text}</p>${kind && !s.next ? moreLink(link({ packetKind: "" }), "Show every kind") : nothing}</div>`; })() : nothing}
          ${!s.loading && (s.packets.length || s.next) ? html`<sierra-load-more class="browser-pagination" .props=${{
            hasMore: !!s.next, loading: s.loadingMore, error: s.pageError || undefined,
            // After a step that found nothing, nothing more is read until the reader asks.
            auto: !s.stalled && !s.paused, label: s.stalled ? "Keep looking further back" : "Load older packets", endLabel: listEnd(listState),
          } satisfies LoadMoreProps} @load-more=${(event: Event) => void loadMore(!!(event as CustomEvent<{ manual?: boolean }>).detail?.manual)}></sierra-load-more>` : nothing}
        </section>
        <section id="packet-detail" class="browser-selection packet-detail" aria-label=${open ? "Selected packet" : "How to read a packet"}>
          ${open ? detailView(s) : howTo()}
        </section>
      </div>
      <p class="meta packets-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. The list does not refresh by itself, so rows do not move while you read; “Check for newer” reads it again.` : s.failed ? "" : "Reading the record…"} What the gateway radios heard is not everything that was sent.</p>`;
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
    const said = packetMessage(p.message);
    const copies = d.copies.map((c) => copyView(c, p)), last = lastHops(d), links = linkRows(d), shared = sharedStart(d), key = prefixKey(d);
    const json = `${GRID_API_ORIGIN}/api/v1/mesh/packets/${p.hash}?at=${encodeURIComponent(p.firstHeardAt)}`;
    return html`
      ${recordHeader({ kicker: "How it reached SIERRA's gateways", title: answer.title, subtitle: `${words.label} · first heard ${packetDay(p.firstHeardAt)}, ${packetClock(p.firstHeardAt)} PT`, actions: close })}
      <div class="packet-answer">${answer.lines.map((line) => html`<p>${line}</p>`)}</div>

      ${said ? html`<section class="report-section packet-said" aria-labelledby="packet-said">
        <h3 id="packet-said">The message</h3>
        <p class="packet-said__text" dir="auto">${said.text}${said.textCut ? html`<span class="text-cut" dir="ltr">${CUT_NOTE.label}<span class="sr-only">${CUT_NOTE.more}</span></span>` : nothing}</p>
        ${said.tidied ? html`<p class="meta packet-said__tidied">${said.tidied}</p>` : nothing}
        ${propertyList({ label: "The message", items: [
          { label: "Channel", value: said.channelName },
          { label: "Name as typed", value: html`${said.sender}<span class="packet-gloss">Whatever the sender typed into their radio. Nobody verifies it, and it proves nothing about who sent the message.</span>` },
          { label: "Wording", value: html`${said.wording}<span class="packet-gloss">How many gateways reported this text themselves. The radios that heard the packet, below, confirm that it was received, not what it says.</span>` },
        ] })}
        <p class="meta">${moreLink(stateUrl({ ...changeView(state, "messages"), channel: said.channel, timeExplicit: false }), `The conversation on ${said.channelName}`)}</p>
      </section>` : nothing}

      <section class="report-section" aria-labelledby="packet-paths">
        <h3 id="packet-paths">${copies.length > 1 ? "The way to each radio" : "The way it came"}</h3>
        ${key ? html`<p class="meta packet-key">${key}</p>` : nothing}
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
          ...(p.check ? [{ label: "Sent by", value: p.check.sender ? `${p.check.sender.name}, at ${packetClock(p.check.sentAt)} PT` : "A radio that is not listed" }]
            : p.kind === "ADVERT" && p.sender ? [{ label: "Announces", value: html`<a class="packet-announces" href=${nodeReport(p.sender.id)}><bdi>${nameText(p.sender.name) || "A node without a name"}</bdi></a><span class="packet-gloss">An announcement carries its node's key and signature, so it names the node for certain.</span>` }]
            : said ? [{ label: "Sent by", value: html`Not known<span class="packet-gloss">The name above is what was typed, not an identity. Grid does not hold the sender and does not guess it.</span>` }]
            : [{ label: "Sent by", value: html`Not known<span class="packet-gloss">The record starts at the first repeater. Grid does not hold the sender and does not guess it.</span>` }]),
          { label: "Longest path recorded", value: p.maxHops === null ? undefined : hopsText(p.maxHops), missing: "No hops: not flooded" },
          { label: "Packet id", value: html`<code class="packet-id">${p.hash}</code><span class="packet-gloss">A fingerprint of the packet, the same at every radio that receives it. It is not its content.</span>` },
        ] })}
        <p class="meta"><a class="packet-json" href=${json}>This packet as JSON</a></p>
      </section>`;
  }

  // ---- Start ----
  // A packet named in the address is read beside the list, not after it, and the page is not busy for it:
  // the open packet says for itself that it is being read.
  selection = urlState(selectionSchema, { signal });
  selection.subscribe((to) => { void open(to, true); }, { signal });
  void open(selection.get(), false);
  void loadDelivery();
  try { await loadFirst(); }
  catch { if (!signal.aborted) store.set({ failed: true }); }
  if (signal.aborted) return;
  store.set({ loading: false });
  const savedY = Number(history.state?.scrollY) || 0;
  if (savedY > 0 && scrollY < savedY - 4) requestAnimationFrame(() => { if (!signal.aborted) scrollTo({ top: savedY, behavior: "instant" }); });
}

/** Beside the list on a wide screen while no packet is open: what opening one shows, in the path's own boxes. */
function howTo() {
  const example: Step[] = [{ role: "sender", label: "Sender", note: "not known", known: false }, { role: "repeater", n: 1, label: "7b", note: "1 of 4", named: false }, { role: "repeater", n: 2, label: "c0", note: "1 of 9", named: false }, { role: "receiver", label: "Gateway radio", note: "heard it" }];
  return html`<div class="packet-how">
    <h2>Choose a packet to see how it reached the gateways</h2>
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
