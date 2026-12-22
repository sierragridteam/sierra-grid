/**
 * Packets heard: a week of broadcasts by hour, and under it the packets of the
 * hour that was opened (or the newest), beside the one that is open. The list
 * leads with who sent a packet or what it said; packets nobody can read are
 * counted and one press away. The open packet is a record (`recordLayout`),
 * as a report on Events is. A caveat is a short
 * label; sentences live in the folded block. Every word is decided in
 * `mesh-packets.ts`; this file reads the API and renders.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { changeView, nodeUrl, packetsUrl, stateUrl, type State as UrlState } from "../state";
import { fmt } from "../render";
import { GRID_API_ORIGIN } from "../client";
import { packetMessage, CUT_NOTE } from "../mesh-messages";
import { viewFor } from "../../config/views";
import { navigate, urlState } from "@sierragridteam/design-system/lib/app";
import { param } from "@sierragridteam/design-system/lib/url-state";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { autoLoad, isShown } from "../auto-load";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, closeLink, feedItem, moreLink, propertyList, recordHeader, recordLayout, recordSection, segmented, stat, timeline } from "@sierragridteam/design-system/lib/ui";
import { defineSelect, type SelectProps } from "@sierragridteam/design-system/lib/select";
import { defineLoadMore, type LoadMoreProps } from "@sierragridteam/design-system/lib/load-more";
import {
  PATH_SWITCH_MAX, lastHopsDiffer, named,
  ABOUT_DATA, CAVEAT, PACKET_KINDS, gatewayRows, isPacketHash, kindWords, linkRows, listCount, listEmpty, listEnd, packetClock, packetDay, packetFacts,
  packetFailure, packetKey, packetReach, packetTitle, pathSteps, reporting,
  type Delivery, type ListState, type Packet, type PacketDetail, type PacketKind, type Read, type Step,
} from "../mesh-packets";
import { lastHopShare, type HeardFrom } from "../mesh-reach";
import { countedHours, nobodyListened, periodDay, periodTitle, streamRhythm, type Rhythm } from "../mesh-rhythm";
import { packetItem, readable, weekHeat } from "../mesh-parts";

/**
 * Back and Forward mount the page again (the router's doing), and a page that
 * was just mounted has the focus on nothing. These two outlive a mount so the
 * focus can be put where the reader was: on the packet they left, or its title.
 */
let traversed = false, lastOpen: { packet: string; at: string } | undefined;
if (typeof addEventListener === "function") addEventListener("popstate", () => { traversed = true; });

/** Most packets are ones nobody here can read, so a page is long enough to hold some that can be. */
const PAGE = 300, PERIOD_PAGE = 500;
const HOUR = 3_600_000, WEEK_HOURS = 168;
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
  packets: Packet[]; next: string; from: string | null; stalled: boolean; paused: boolean; layout: number; loading: boolean; failed: boolean; loadingMore: boolean; pageError: string;
  delivery: Read<Delivery>; week: Read<{ hours: number[]; rhythm: Rhythm }>; narrow: boolean; hears?: HeardFrom; selected: Selection; opened: Opened; readAt: number; refreshing: boolean;
  /** The gateway whose path is shown, when several heard the packet; "" is the first. */
  pathOf: string;
};

export async function mount(ctx: Context) {
  defineSelect(); defineLoadMore();
  const { state, client, $, signal } = ctx;
  const kind = (state.packetKind || "") as PacketKind | "";
  const phone = matchMedia("(max-width: 700px)");
  const from = Date.parse(state.packetsFrom || ""), to = Date.parse(state.packetsTo || ""), period = Number.isFinite(from) && Number.isFinite(to);
  // Asking for a kind is asking to see it: nothing of that kind is held back.
  const everything = !!state.packetsAll || !!kind;
  const hoursEnd = Math.floor(Date.now() / HOUR) * HOUR;
  const store = createStore<Page>({
    packets: [], next: "", from: null, stalled: false, paused: false, layout: 0, loading: true, failed: false, loadingMore: false, pageError: "",
    delivery: { state: "loading" }, week: { state: "loading" }, narrow: phone.matches, selected: { packet: state.packet || "", at: state.packetAt || "" }, opened: { state: "none" }, readAt: 0, refreshing: false, pathOf: "",
  });
  const link = (patch: Partial<UrlState>) => stateUrl({ ...state, ...patch });
  phone.addEventListener("change", () => store.set({ narrow: phone.matches }), { signal });

  // ---- The list ----
  const windowFrom = period ? state.packetsFrom! : new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  // `next` is the cursor of the list on screen. `list` counts the lists there have been: a refresh that
  // replaces the list starts another, and an older page still in flight for the one before is dropped.
  let next = "", list = 0;
  /** One step through the record: a page, or up to EMPTY_PAGES of them while they come back empty with more behind. */
  async function readPage(before: string) {
    let cursor = before, last;
    for (let i = 0; i < EMPTY_PAGES; i++) {
      last = await data(client.listMeshPackets({ from: windowFrom, ...(period ? { to: state.packetsTo! } : {}), limit: period ? PERIOD_PAGE : PAGE, ...(kind ? { kind } : {}), ...(cursor ? { before: cursor } : {}) }, { signal }));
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
  // A list that comes back into the layout (a phone turned, a window widened) counts like a scroll. The page is drawn
  // again so the end marker, which was refused while the list was hidden and is still waiting, measures itself anew.
  let refusedHidden = false;
  addEventListener("resize", () => {
    if (!refusedHidden || !isShown(ctx.root.querySelector(".browser-results"))) return;
    refusedHidden = false;
    auto.scrolled();
    store.set({ paused: false, layout: store.get().layout + 1 });
  }, { passive: true, signal });
  async function loadMore(manual: boolean) {
    const now = store.get();
    // A step that found nothing is not repeated by scrolling: only a click goes further back.
    if (now.loadingMore || !next || (now.stalled && !manual)) return;
    // Nor is anything read by itself while the list is not shown (a phone with a packet open), or past the bound.
    const shown = isShown(ctx.root.querySelector(".browser-results"));
    if (!auto.take(manual, shown)) { refusedHidden ||= !shown; return; }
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
      if (!signal.aborted) store.set({ delivery: { state: "ready", value: d } });
    } catch { if (!signal.aborted) store.set({ delivery: { state: "failed" } }); }
  }
  async function loadWeek() {
    try {
      const d = await data(client.getMeshDelivery({ bucket: "HOUR", from: new Date(hoursEnd - WEEK_HOURS * HOUR).toISOString(), to: new Date(hoursEnd).toISOString() }, { signal }));
      if (!signal.aborted) {
        const through = Date.parse(d.stream.rolledUpThrough ?? ""), hours = countedHours(through).filter((t) => t >= hoursEnd - WEEK_HOURS * HOUR);
        store.set({ week: { state: "ready", value: { hours, rhythm: streamRhythm(d.activity ?? [], hours, through) } } });
      }
    } catch { if (!signal.aborted) store.set({ week: { state: "failed" } }); }
  }
  /** What each gateway's last day came through, to say whether a route is a usual one. Read once a packet is open; without it nothing is said. */
  let askedHears = false;
  function loadHears() {
    if (askedHears) return;
    askedHears = true;
    void data(client.getMeshHeardFrom({}, { signal })).then((d) => { if (!signal.aborted) store.set({ hears: d as unknown as HeardFrom }); }, () => {});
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
        const rows = [...ctx.root.querySelectorAll<HTMLElement>(".packet-item")];
        const row = rows.find((r) => r.dataset.packet === was.packet && (!was.at || r.dataset.at === was.at)) ?? rows.find((r) => r.dataset.packet === was.packet);
        (row?.querySelector("a") ?? ctx.root.querySelector<HTMLElement>("#packet-list-heading"))?.focus({ preventScroll: true });
      });
      return;
    }
    lastOpen = { packet, at: to.at };
    loadHears();
    store.set({ selected: { packet, at: to.at }, opened: { state: "loading" }, pathOf: "" });
    // The open packet's title takes the focus, so a keyboard or screen reader lands on the answer.
    // It is a new element once the packet has loaded, so it is focused again then, unless the reader has moved on.
    const focusTitle = () => requestAnimationFrame(() => {
      if (signal.aborted || mine !== run || !byReader) return;
      const title = $("packet-detail").querySelector<HTMLElement>(".record-header__title");
      if (document.activeElement === document.body || $("packet-detail").contains(document.activeElement) || document.activeElement?.closest(".packet-item")) title?.focus({ preventScroll: true });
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

  /** Everything longer than a label, once, folded. */
  const about = () => html`<details class="report-older packet-about"><summary>About this data</summary>${ABOUT_DATA.map((line) => html`<p>${line}</p>`)}</details>`;
  const block = (title: string, body: Parameters<typeof recordSection>[1], id: string) => recordSection({ title, id }, body);
  const chip = (text: string) => (text ? badge(text, { tone: "muted", dot: false }) : nothing);

  // ---- The page ----
  const kindOptions = [{ value: "", label: "Every kind", short: "Every kind" }, ...PACKET_KINDS.map((k) => ({ value: k, label: kindWords(k).filter, short: kindWords(k).filter }))];
  region($("content"), store, (s) => {
    const rep = reporting(s.delivery, Date.now());
    const listState: ListState = { loading: s.loading, failed: s.failed, packets: s.packets, more: !!s.next, kind, from: s.from, stream: rep.state };
    const open = !!s.selected.packet;
    const rows = everything ? s.packets : s.packets.filter(readable), held = s.packets.length - rows.length;
    const unheard = period && s.week.state === "ready" && nobodyListened(from, to, s.week.value.hours, s.week.value.rhythm);
    const total = s.packets.length.toLocaleString("en-US");
    const count = period && !s.loading && !s.failed ? (unheard && !s.packets.length ? "No gateway was listening" : `${s.next ? "More than " : ""}${total} ${s.packets.length === 1 ? "packet" : "packets"}`) : "";
    let day = "";
    return html`
      ${pageHero(period ? { title: periodTitle(from, to), lead: html`${[count, periodDay(from)].filter(Boolean).join(" · ")} · <a class="link-more" href=${packetsUrl(state)}>Latest packets</a>` } : { title: "Packets heard", lead: rep.line })}
      ${rep.warning && !period ? html`<div class="packets-warning">${callout(rep.warning, { tone: "brass", title: "The record is not current" })}</div>` : nothing}
      ${recordSection({ title: "The last seven days", level: 2, note: "broadcasts a minute", class: "packets-week" }, s.week.state === "ready"
        ? weekHeat({ label: "Broadcasts by hour", hours: s.week.value.hours, rhythm: s.week.value.rhythm, unit: "/min", state, narrow: s.narrow, selectedFrom: period ? from : undefined })
        : html`<p class="meta" role="status">${s.week.state === "failed" ? "The hourly record could not be read." : "Reading the week…"}</p>`)}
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
            <p id="packet-count" class="meta" role="status">${everything || s.failed || !s.packets.length ? (unheard && !s.packets.length ? "" : listCount(listState)) : `${rows.length.toLocaleString("en-US")} readable of ${total}${s.next ? " newest" : ""}`}</p>
            ${!kind && s.packets.length && (held || state.packetsAll) ? html`<a class="filter-reset" href=${link({ packetsAll: !state.packetsAll, packet: "", packetAt: "" })}>${state.packetsAll ? "Only readable" : `Show all ${total}`}</a>` : nothing}
            ${s.readAt && !period ? html`<button type="button" class="filter-reset" ?disabled=${s.refreshing || s.loadingMore} @click=${() => void refresh()}>${s.refreshing ? "Reading…" : "Check for newer"}</button>` : nothing}
          </div>
          ${s.loading && !s.packets.length ? html`<div aria-hidden="true">${[0, 1, 2, 3, 4, 5].map(() => html`<div class="skeleton skeleton--row"></div>`)}</div>` : nothing}
          ${rows.length ? html`<ol id="packet-rows" class="feed packet-rows">${repeat(rows, packetKey, (p) => {
            const on = packetDay(p.firstHeardAt), heading = !period && on !== day ? ((day = on), html`<li class="packet-day"><h3 class="browser-day">${on}</h3></li>`) : nothing;
            const current = p.hash === s.selected.packet && (!s.selected.at || s.selected.at === p.firstHeardAt);
            return html`${heading}<li class="packet-item" data-packet=${p.hash} data-at=${p.firstHeardAt}>${packetItem(p, state, { selected: current, onSelect: () => select({ packet: p.hash, at: p.firstHeardAt }) })}</li>`;
          })}</ol>` : s.packets.length ? html`<div class="browser-empty"><h2>Nothing readable here</h2><p>${total} packets were heard: none named a sender or carried public text.</p></div>` : nothing}
          ${s.failed && !s.packets.length ? html`<p><button class="btn btn--outline" data-retry>Try again</button></p>`
            : s.failed ? html`<p class="meta" role="status">Newer packets could not be read; the list is as of ${fmt(s.readAt)}.</p>` : nothing}
          ${!s.loading && !s.failed && !s.packets.length ? (() => { const empty = unheard ? { title: "Not listening", text: "No gateway radio has a record of these hours, so what was sent is not known." } : period ? { title: "No packets listed", text: "None were recorded in this period." } : listEmpty(listState); return html`<div class="browser-empty"><h2>${empty.title}</h2><p>${empty.text}</p>${kind && !s.next ? moreLink(link({ packetKind: "" }), "Show every kind") : nothing}</div>`; })() : nothing}
          ${!s.loading && (s.packets.length || s.next) ? html`<sierra-load-more class="browser-pagination" .props=${{
            hasMore: !!s.next, loading: s.loadingMore, error: s.pageError || undefined,
            // After a step that found nothing, nothing more is read until the reader asks.
            auto: !s.stalled && !s.paused, label: s.stalled ? "Keep looking further back" : "Load older packets", endLabel: period ? "" : listEnd(listState),
          } satisfies LoadMoreProps} @load-more=${(event: Event) => void loadMore(!!(event as CustomEvent<{ manual?: boolean }>).detail?.manual)}></sierra-load-more>` : nothing}
        </section>
        <section id="packet-detail" class="browser-selection packet-detail" aria-label=${open ? "Selected packet" : "No packet chosen"}>
          ${open ? detailView(s) : html`<p class="meta packet-how">Choose a packet to see its path to the gateways.</p>`}
        </section>
      </div>
      ${open ? nothing : about()}
      <p class="meta packets-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. ` : s.failed ? "" : "Reading the record… "}${CAVEAT}</p>`;
  }, { signal });

  // ---- The trail: Mesh network / Packets heard / this packet ----
  const stacked = matchMedia("(max-width: 1099px)");
  stacked.addEventListener("change", () => paintTrail(store.get()), { signal });
  const paintTrail = (s: Page) => {
    const trail = $("trail"), mesh = viewFor("mesh"), here = viewFor("packets");
    const crumb = (text: string, href?: string) => { const el = document.createElement(href ? "a" : "span"); el.textContent = text; if (href) (el as HTMLAnchorElement).href = href; else el.setAttribute("aria-current", "page"); return el; };
    const gap = () => { const el = document.createElement("span"); el.setAttribute("aria-hidden", "true"); el.textContent = " / "; return el; };
    const title = !s.selected.packet ? "" : s.opened.state === "ready" ? packetTitle(s.opened.value.packet, packetMessage(s.opened.value.packet.message)?.text).title : "Packet";
    // Where the open packet stands alone (a phone), its kind and title are right under the trail, so the trail ends at the list.
    const clipped = [...title].length > 40 ? `${[...title].slice(0, 40).join("").trimEnd()}…` : title;
    const short = stacked.matches ? "" : clipped;
    const list = crumb(here.label, title ? link({ packet: "", packetAt: "" }) : undefined);
    if (title) list.addEventListener("click", (event) => { const e = event as MouseEvent; if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); select({ packet: "", at: "" }); });
    const want = [mesh.label, here.label, short].filter(Boolean).join(" / ");
    if (trail.textContent === want && !!trail.querySelector("a + span + a") === !!title) return;
    trail.replaceChildren(crumb(mesh.label, mesh.path), gap(), list, ...(short ? [gap(), crumb(short)] : []));
    trail.hidden = false;
  };
  store.subscribe(paintTrail, { signal });
  ctx.root.addEventListener("grid:trail", () => paintTrail(store.get()), { signal });


  function detailView(s: Page) {
    const close = closeLink(link({ packet: "", packetAt: "" }), { label: "Close this packet", onClose: () => select({ packet: "", at: "" }) });
    if (s.opened.state === "failed") {
      const failure = packetFailure(s.opened.error);
      return html`${recordHeader({ title: failure.title, actions: close })}
        <p>${failure.text}</p>
        <p class="meta">Packet id <code>${s.selected.packet}</code></p>
        ${failure.missing ? nothing : html`<p><button type="button" class="btn btn--outline" @click=${() => void open(s.selected, false)}>Try again</button></p>`}`;
    }
    if (s.opened.state !== "ready")
      return html`${recordHeader({ title: "Reading this packet…", actions: close })}<div aria-hidden="true"><div class="skeleton skeleton--row"></div><div class="skeleton skeleton--row"></div><div class="skeleton skeleton--row"></div></div>`;
    const d = s.opened.value, p = d.packet;
    const said = packetMessage(p.message);
    const title = packetTitle(p, said?.text), reach = packetReach(d), rows = gatewayRows(d), links = linkRows(d);
    const heard = d.copies, shown = heard.find((c) => c.radio.id === s.pathOf) ?? heard[0];
    const path = shown ? pathSteps(shown, p) : undefined, lastHops = lastHopsDiffer(d);
    const json = `${GRID_API_ORIGIN}/api/v1/mesh/packets/${p.hash}?at=${encodeURIComponent(p.firstHeardAt)}`;
    const node = (id: string | undefined, name: string) => (id ? html`<a href=${nodeUrl(state, id)}><bdi>${name}</bdi></a>` : html`<bdi>${name}</bdi>`);
    const stepLabel = (x: Step) => html`${x.role === "repeater" && !x.named ? html`<code>${x.label}</code>` : node(x.id, x.label)} ${chip(x.chip)}`;
    const byId = new Map(heard.map((c) => [c.radio.id, c]));
    const gateway = (r: (typeof rows)[number]) => {
      const copy = byId.get(r.id), share = copy ? lastHopShare(s.hears, copy) : undefined;
      return feedItem({ dense: true, level: 4, title: html`<bdi>${r.name}</bdi>`, href: nodeUrl(state, r.id),
        place: r.state !== "heard" ? undefined : html`${[r.heard && `${r.heard} PT`, /^\d+$/.test(r.hops) ? `${r.hops} ${r.hops === "1" ? "hop" : "hops"}` : r.hops, r.signal, r.copies].filter(Boolean).join(" · ")}${r.lastHop && (share !== undefined || lastHops) ? html`<br>Last through <bdi>${r.lastHop.label}</bdi>${share !== undefined ? `, as ${Math.max(1, Math.round(share * 100))}% of what it heard in 24 h` : ""}` : nothing}`,
        trailing: badge(r.status, { tone: r.tone, dot: r.state === "heard" }) });
    };
    return recordLayout({
      header: recordHeader({ tags: title.title === kindWords(p.kind).label ? [] : [kindWords(p.kind).label], title: title.title, actions: close }),
      facts: html`${said ? html`${stat({ label: "Name", value: html`<bdi>${said.sender}</bdi>`, sub: "as typed, unverified" })}
          ${stat({ label: "Channel", value: said.channelName, href: stateUrl({ ...changeView(state, "messages"), channel: said.channel, timeExplicit: false }), actionLabel: `Messages on ${said.channelName}` })}` : nothing}
        ${stat({ label: "First heard", value: packetClock(p.firstHeardAt), sub: packetDay(p.firstHeardAt), href: packetsUrl(state, Math.floor(Date.parse(p.firstHeardAt) / HOUR) * HOUR, (Math.floor(Date.parse(p.firstHeardAt) / HOUR) + 1) * HOUR), actionLabel: "Packets heard in this hour" })}
        ${stat({ label: "Reached", value: reach.value, sub: html`${reach.sub} ${reach.chips.filter((c) => !/not listening/.test(c)).map(chip)}` })}`,
      main: path ? block("Path", html`${heard.length <= 1 ? nothing : heard.length > PATH_SWITCH_MAX
        ? html`<div class="packet-switch packet-switch--select"><sierra-select .props=${{ id: "packet-path-gateway", value: shown!.radio.id, variant: "filter", label: "Path to", prefix: "Path to", options: heard.map((c) => ({ value: c.radio.id, label: named(c.radio) })) } satisfies SelectProps}
            @change=${(event: Event) => store.set({ pathOf: (event.currentTarget as { value?: string }).value || "" })}></sierra-select></div>`
        : html`<div class="reach-switch packet-switch">${segmented({ name: "packet-path-gateway", label: "Path to", options: heard.map((c) => ({ value: c.radio.id, label: named(c.radio) })), value: shown!.radio.id, onChange: (value) => store.set({ pathOf: value }) })}</div>`}<div class="packet-path" data-path=${path.text}>${timeline({ label: `Path: ${path.text}`, items: path.steps.map((x) => ({
        time: x.role === "sender" ? "Sent" : x.role === "receiver" ? "Heard" : String(x.n), label: stepLabel(x), state: x.role === "receiver" ? "now" as const : "past" as const })) })}</div>`, "packet-path") : undefined,
      aside: block("Gateways", html`<div class="feed packet-gateways">${rows.map(gateway)}</div>`, "packet-gateways"),
      asideLabel: "What each gateway recorded",
      raw: html`<details class="report-older packet-details"><summary>Packet details</summary>
        ${title.cut && said ? html`<p class="packet-said__text" dir="auto">${said.text}${said.textCut ? html`<span class="text-cut" dir="ltr">${CUT_NOTE.label}<span class="sr-only">${CUT_NOTE.more}</span></span>` : nothing}</p>` : nothing}
        ${propertyList({ label: "Packet details", items: [
          { label: "Packet id", value: html`<code class="packet-id">${p.hash}</code>` },
          ...packetFacts(p, d.copies),
          ...(p.message ? [{ label: "Text reported by", value: `${p.message.corroboratedBy} ${p.message.corroboratedBy === 1 ? "gateway" : "gateways"}` }] : []),
          ...(said?.tidied ? [{ label: "Text", value: "Tidied or cut by this page" }] : []),
        ] })}
        ${links.length ? html`<div class="table-scroll"><table class="table packet-hops__table"><caption>Every hop recorded</caption>
          <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Copies</th></tr></thead>
          <tbody>${links.map((l) => html`<tr><td>${l.from}</td><td>${l.to} ${chip(l.chip)}</td><td>${l.copies}</td></tr>`)}</tbody>
        </table></div>` : nothing}
        <p class="meta"><a class="packet-json" href=${json}>This packet as JSON</a></p>
      </details>
        ${about()}`,
    });
  }

  // ---- Start ----
  // A packet named in the address is read beside the list, not after it, and the page is not busy for it:
  // the open packet says for itself that it is being read.
  selection = urlState(selectionSchema, { signal });
  let quietly = false;
  selection.subscribe((to) => { void open(to, !quietly); }, { signal });
  const byHistory = traversed;
  traversed = false;
  void open(selection.get(), byHistory && !!selection.get().packet);
  void loadDelivery(); void loadWeek();
  try { await loadFirst(); }
  catch { if (!signal.aborted) store.set({ failed: true }); }
  if (signal.aborted) return;
  store.set({ loading: false });
  // Beside a list there is room for a packet, so the newest is open, as on Events. It takes no focus and no step of history.
  const first = (everything ? store.get().packets : store.get().packets.filter(readable))[0];
  if (first && wide() && !byHistory && !selection.get().packet) {
    const to = { packet: first.hash, at: first.firstHeardAt };
    history.replaceState(history.state, "", selection.href(to));
    quietly = true; selection.set(to); quietly = false;
  }
  // Back to the list from a packet: the focus goes to that packet's row, or the list's heading, not to nothing.
  if (byHistory && !selection.get().packet) requestAnimationFrame(() => {
    if (signal.aborted || document.activeElement !== document.body) return;
    const rows = [...ctx.root.querySelectorAll<HTMLElement>(".packet-item")];
    const row = lastOpen && (rows.find((r) => r.dataset.packet === lastOpen!.packet && r.dataset.at === lastOpen!.at) ?? rows.find((r) => r.dataset.packet === lastOpen!.packet));
    (row?.querySelector("a") || ctx.root.querySelector<HTMLElement>("#packet-list-heading"))?.focus({ preventScroll: true });
  });
  const savedY = Number(history.state?.scrollY) || 0;
  if (savedY > 0 && scrollY < savedY - 4) requestAnimationFrame(() => { if (!signal.aborted) scrollTo({ top: savedY, behavior: "instant" }); });
}
