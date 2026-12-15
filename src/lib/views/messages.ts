/**
 * Messages on public channels: the text messages SIERRA's gateway radios
 * heard on the channels the Grid publishes, a channel at a time, newest
 * first. Every word is decided in `mesh-messages.ts`; this file reads the API
 * and renders. A message's text and its sender's name are a stranger's: they
 * reach the page only as text nodes, and nothing in them becomes a link.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { changeView, stateUrl, type State as UrlState } from "../state";
import { fmt } from "../render";
import { navigate } from "@sierragridteam/design-system/lib/app";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { autoLoad, isShown } from "../auto-load";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, card, moreLink, segmented } from "@sierragridteam/design-system/lib/ui";
import { defineLoadMore, type LoadMoreProps } from "@sierragridteam/design-system/lib/load-more";
import { reporting, type Delivery, type Read } from "../mesh-packets";
import {
  ABOUT, HOW_TO_READ, NAMES_NOTE, NO_CHANNELS, CHANNEL_MAX, CUT_NOTE, STUCK, channelsEmpty, gatewayLine, nameText, olderStep, groupByChannel, listCount, listEnd, messageKey, messageView, recordWarning,
  type ListState, type Message,
} from "../mesh-messages";

const PAGE = 100;
/** As the packet list: a request can come back empty with more behind it, and that many are followed for one step. */
const EMPTY_PAGES = 5;
/** The whole kept record is asked for (the service moves `from` up to where the record starts and names it in its answer). */
const WINDOW_DAYS = 8;
type Page = {
  messages: Message[]; channels: string[] | null; next: string; from: string | null; stalled: boolean; paused: boolean; stuck: boolean; loading: boolean; failed: boolean; loadingMore: boolean; pageError: string;
  delivery: Read<Delivery>; readAt: number; refreshing: boolean;
};

export async function mount(ctx: Context) {
  defineLoadMore();
  const { state, client, $, signal } = ctx;
  const channel = state.channel || "";
  const store = createStore<Page>({ messages: [], channels: null, next: "", from: null, stalled: false, paused: false, stuck: false, loading: true, failed: false, loadingMore: false, pageError: "", delivery: { state: "loading" }, readAt: 0, refreshing: false });
  const link = (patch: Partial<UrlState>) => stateUrl({ ...state, ...patch });
  const packetUrl = (m: { hash: string; at: string }) => stateUrl({ ...changeView(state, "packets"), packet: m.hash, packetAt: m.at, timeExplicit: false });

  const windowFrom = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  let next = "", list = 0;
  async function readPage(before: string) {
    let cursor = before, last;
    for (let i = 0; i < EMPTY_PAGES; i++) {
      last = await data(client.listMeshMessages({ from: windowFrom, limit: PAGE, ...(channel ? { channel } : {}), ...(cursor ? { before: cursor } : {}) }, { signal }));
      // An empty page with more behind it is followed, as long as the service names a new place to go on from.
      if (last.messages.length || !last.truncated || !last.nextBefore || last.nextBefore === cursor) break;
      cursor = last.nextBefore;
    }
    return last!;
  }
  const cursorOf = (page: { truncated: boolean; nextBefore: string }) => (page.truncated ? page.nextBefore : "");
  const merged = (a: Message[], b: Message[]) => [...new Map([...a, ...b].map((m) => [messageKey(m), m])).values()];
  async function loadFirst() {
    const page = await readPage("");
    if (signal.aborted) return;
    const had = store.get().messages, fresh = page.messages as Message[];
    const seen = new Set(had.map(messageKey));
    // A refresh joins what is already read when the two overlap; when they do not, the new page replaces it, so no gap hides in the list.
    if (had.length && (fresh.some((m) => seen.has(messageKey(m))) || !page.truncated)) store.set({ messages: merged(had, fresh), channels: page.channels, from: page.from, readAt: Date.now() });
    else {
      list++;
      next = cursorOf(page);
      store.set({ messages: fresh, channels: page.channels, next, from: page.from, stalled: !fresh.length && !!next, stuck: false, loadingMore: false, pageError: "", readAt: Date.now() });
    }
  }
  // No more than a few pages in a row are read without the reader scrolling or asking (`auto-load.ts`).
  const auto = autoLoad();
  addEventListener("scroll", () => { if (auto.scrolled()) store.set({ paused: false }); }, { capture: true, passive: true, signal });
  async function loadMore(manual: boolean) {
    const now = store.get();
    if (now.loadingMore || !next || (now.stalled && !manual)) return;
    if (!auto.take(manual, isShown(ctx.root.querySelector(".messages-main")))) return;
    const mine = list, asked = next;
    store.set({ loadingMore: true, pageError: "", paused: auto.spent });
    try {
      const page = await readPage(asked);
      if (signal.aborted || mine !== list) return;
      const had = store.get().messages, step = olderStep(had.map(messageKey), (page.messages as Message[]).map(messageKey), asked, page);
      next = step.next;
      store.set({ messages: merged(had, page.messages as Message[]), next, from: page.from, stalled: step.stalled, stuck: step.stuck });
    } catch { if (!signal.aborted && mine === list) store.set({ pageError: "Older messages could not be read. The ones above are kept; try again." }); }
    finally { if (!signal.aborted && mine === list) store.set({ loadingMore: false }); }
  }
  async function loadDelivery() {
    try {
      const d = await data(client.getMeshDelivery({ bucket: "WINDOW" }, { signal }));
      if (!signal.aborted) store.set({ delivery: { state: "ready", value: d } });
    } catch { if (!signal.aborted) store.set({ delivery: { state: "failed" } }); }
  }
  async function refresh() {
    if (store.get().refreshing) return;
    store.set({ refreshing: true });
    try { await Promise.all([loadFirst().then(() => store.set({ failed: false })), loadDelivery()]); }
    catch { if (!signal.aborted) store.set({ failed: true }); }
    finally { if (!signal.aborted) store.set({ refreshing: false }); }
  }

  region($("content"), store, (s) => {
    const rep = reporting(s.delivery, Date.now()), warning = recordWarning(rep);
    const listState: ListState = { loading: s.loading, failed: s.failed, count: s.messages.length, more: !!s.next || s.stuck, from: s.from, channel, stream: rep.state, quiet: rep.quiet.length };
    const channels = s.channels ?? [];
    const groups = s.channels === null && !s.messages.length ? [] : groupByChannel(s.messages, channels, channel);
    const options = [{ value: "", label: "Every channel" }, ...channels.map((c) => ({ value: c, label: channelName(c) }))];
    const heard = groups.filter((g) => g.messages.length), empty = groups.filter((g) => !g.messages.length).map((g) => g.channel);
    return html`
      ${pageHero({ kicker: "SIERRA mesh · public channels", title: "Messages on public channels", lead: ABOUT })}
      ${warning ? html`<div class="messages-warning">${callout(warning, { tone: "brass", title: "The record is not current" })}</div>` : nothing}
      <div class="columns columns--wide-narrow messages-layout">
        <section class="messages-main" aria-label="Messages">
          ${channels.length > 1 ? html`<div class="messages-filter">${segmented({ name: "message-channel", label: "Channel", options, value: channel, onChange: (value) => void navigate(link({ channel: value })) })}</div>` : nothing}
          <div class="browser-count">
            <p id="message-count" class="meta" role="status">${listCount(listState)}</p>
            ${s.readAt ? html`<button type="button" class="filter-reset" ?disabled=${s.refreshing || s.loadingMore} @click=${() => void refresh()}>${s.refreshing ? "Reading…" : "Check for newer"}</button>` : nothing}
          </div>
          ${s.loading && !s.messages.length ? html`<div aria-hidden="true">${[0, 1, 2, 3, 4].map(() => html`<div class="skeleton skeleton--row"></div>`)}</div>` : nothing}
          ${s.failed && !s.messages.length ? callout(html`<p>Nothing here says what was or was not said on any channel.</p><button class="btn btn--outline" data-retry>Try again</button>`, { tone: "brass" })
            : s.failed ? html`<p class="meta" role="status">Newer messages could not be read; the conversation is as of ${fmt(s.readAt)}.</p>` : nothing}
          ${!s.loading && !s.failed && s.channels !== null && !channels.length && !s.messages.length ? html`<div class="browser-empty"><h2>${NO_CHANNELS.title}</h2><p>${NO_CHANNELS.text}</p></div>` : nothing}
          ${s.messages.length ? html`<p class="meta messages-names">${NAMES_NOTE}</p>` : nothing}
          ${s.loading && !s.messages.length ? nothing : repeat(heard, (g) => g.channel, (g) => channelView(g.channel, g.messages, listState))}
          ${s.loading && !s.messages.length ? nothing : emptyChannels(empty, listState, s.failed, !heard.length)}
          ${s.stuck ? html`<p class="meta messages-stuck" role="status">${STUCK}</p>` : nothing}
          ${!s.loading && (s.messages.length || s.next) ? html`<sierra-load-more class="browser-pagination" .props=${{
            hasMore: !!s.next, loading: s.loadingMore, error: s.pageError || undefined,
            auto: !s.stalled && !s.paused, label: s.stalled ? "Keep looking further back" : "Load older messages", endLabel: s.stuck ? "" : listEnd(listState),
          } satisfies LoadMoreProps} @load-more=${(event: Event) => void loadMore(!!(event as CustomEvent<{ manual?: boolean }>).detail?.manual)}></sierra-load-more>` : nothing}
        </section>
        <aside class="messages-aside" aria-label="About these messages">
          ${card({ variant: "panel", title: "Who was listening", kicker: "Gateway radios", as: "section", actions: moreLink(stateUrl({ ...changeView(state, "reach"), node: "", compare: "", timeExplicit: false }), "What the gateways hear") },
            html`<p id="message-gateways">${gatewayLine(rep)}</p><p class="meta">A message is here only if a gateway heard it. Nothing is recorded while a gateway's host is using it.</p>`)}
          ${card({ variant: "panel", title: "How to read a message", as: "section" },
            html`<dl class="messages-key">${HOW_TO_READ.map((k) => html`<div><dt>${k.term}</dt><dd>${k.text}</dd></div>`)}</dl>`)}
        </aside>
      </div>
      <p class="meta messages-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. The conversation does not refresh by itself; “Check for newer” reads it again.` : s.failed ? "" : "Reading the messages…"} What the gateway radios heard is not everything that was sent.</p>`;
  }, { signal });

  /** A channel's name as shown: the service's, and still one line of bounded length. */
  const channelName = (name: string) => nameText(name, CHANNEL_MAX) || "A channel without a name";
  /** The channels with nothing listed, said once for all of them after the ones with messages: a line, not a heading and a paragraph each. */
  function emptyChannels(names: string[], listState: ListState, failed: boolean, alone: boolean) {
    if (!names.length || failed) return nothing;
    const empty = channelsEmpty(names, listState);
    return html`<section class=${`channels-empty${alone ? " channels-empty--alone" : ""}`} aria-label="Channels with nothing listed">
      <p class="channel__empty"><strong>${empty.title}.</strong> ${empty.text}</p>
      ${channel && !listState.more ? moreLink(link({ channel: "" }), "Show every channel") : nothing}
    </section>`;
  }
  function channelView(name: string, messages: Message[], listState: ListState) {
    const id = `channel-${name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40) || "x"}`;
    let day = "";
    return html`<section class="channel" aria-labelledby=${id}>
      <h2 id=${id} class="channel__name"><bdi>${channelName(name)}</bdi><span class="meta">${messages.length.toLocaleString("en-US")}${listState.more ? " read so far" : messages.length === 1 ? " message" : " messages"}</span></h2>
      <ol class="message-list">${repeat(messages, messageKey, (m) => {
        const v = messageView(m);
        const heading = v.day !== day ? ((day = v.day), html`<li class="message-day"><h3 class="browser-day">${v.day}</h3></li>`) : nothing;
        // The name and the text are bound as text: lit never parses them, and nothing here turns a URL in them into a link.
        return html`${heading}<li class="message" data-message=${v.hash}>
          <time class="message__time" datetime=${v.at}>${v.time}<span class="sr-only"> PT</span></time>
          <div class="message__body">
            <p class=${`message__sender${v.senderGiven ? "" : " is-missing"}`}><span class="sr-only">Name as typed: </span><bdi>${v.sender}</bdi></p>
            <p class="message__text" dir="auto">${v.text}${v.textCut ? html`<span class="text-cut" dir="ltr">${CUT_NOTE.label}<span class="sr-only">${CUT_NOTE.more}</span></span>` : nothing}</p>
            <p class="message__meta">
              <span class="message__hops">${v.hops}</span>
              <span>${v.heardBy}</span>
              ${v.wording.weak ? html`<span>${v.wording.text}</span>` : badge(v.wording.text, { tone: "ok" })}
              <a class="message__packet" href=${packetUrl(v)}>Its path<span class="sr-only"> to the gateways, packet ${v.hash}</span></a>
            </p>
            ${v.clock ? html`<p class="message__meta">${v.clock}</p>` : nothing}
            ${v.tidied ? html`<p class="message__meta message__tidied">${v.tidied}</p>` : nothing}
          </div>
        </li>`;
      })}</ol>
    </section>`;
  }

  void loadDelivery();
  try { await loadFirst(); }
  catch (error) {
    if (signal.aborted) return;
    // A channel the service does not publish is refused (400): the address is put right, without the filter.
    if (channel && Number((error as { status?: unknown })?.status) === 400) return void navigate(link({ channel: "" }), { replace: true });
    store.set({ failed: true });
  }
  if (signal.aborted) return;
  store.set({ loading: false });
}
