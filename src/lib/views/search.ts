/**
 * Search: the one place text is searched. The box finds the best few reports,
 * mesh nodes, monitored roads, cameras and scanner feeds and leads to each
 * one's page; for reports and nodes it can also list every match, newest
 * first, or search the revision history: every version of a report Grid has
 * stored, including wording a source has since changed. The Events page
 * browses by type, status and importance, not by text.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { stateUrl, nodeUrl } from "../state";
import { httpUrl } from "../render";
import { humanize, relativeTime, reportFeedProps, typeLabel, type Report } from "../event-model";
import { regionalTime } from "../time";
import { historyCount, historyEmpty, matchCount, matchExcerpt, revisionSpan, searchFailure, searchParams, MAX_QUERY, type Match } from "../search-model";
import { allOfKind, finderAnswer, finderEmpty, finderKinds, kindLayers, kindNoun, listEmpty, type ListedKind } from "../finder-model";
import type { EventQuery, V1SearchHit, V1SearchResults } from "@sierragridteam/sdk";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { callout, feedItem, moreLink, searchField, type FeedItemProps } from "@sierragridteam/design-system/lib/ui";
import { defineLoadMore, type LoadMoreProps } from "@sierragridteam/design-system/lib/load-more";
import { focusOnKey } from "@sierragridteam/design-system/lib/dom";

/** How long after the last keystroke the question is sent. */
const SEARCH_DELAY_MS = 250;
/** Hits shown per kind; the group says when there are more. */
const PER_KIND = 5;
/** The URL restores at most this many pages of a full list (state.ts clamps `pages` to 20). */
const MAX_PAGES = 20;

/** `history` is set in a search of the revision history: which of the report's revisions matched. */
type Row = { report: Report; match: Match; history?: { first: number; last: number; lastAt: string; matching: number } };
/** A full list of one kind: every match the service has, a page at a time. */
type Listing = { rows: Row[]; token: string; pages: number; total: number | null; since: string | null };

export async function mount(ctx: Context) {
  defineLoadMore();
  const { state, client, $, signal } = ctx;
  // "" is the best few of every kind; a kind is that kind listed in full.
  // It needs text: without any, the page is plain Search and the next text asks for the best of every kind.
  let kind: ListedKind | "REVISIONS" | "" = state.query ? state.searchKind || "" : "";
  state.searchKind = kind;
  const current = () => kind;
  const store = createStore({ query: state.query || "", asked: "", searching: false, error: "", result: null as V1SearchResults | null, listing: null as Listing | null, loadingMore: false, pageError: "" });

  // Where each kind of hit lives in Grid.
  const page = (topic: "roads" | "cameras" | "scanners") => stateUrl({ ...state, topic, layer: "ALL", eventStatus: "current", severity: "", query: "", searchKind: "", record: "", revision: "", browserPages: 1, autoSelect: true, timeExplicit: false });
  const report = (id: string, mesh: boolean) => mesh ? nodeUrl(state, id) : stateUrl({ ...state, topic: "events", layer: "ALL", eventStatus: "all", severity: "", query: "", searchKind: "", record: id, revision: "", browserPages: 1, autoSelect: true, timeExplicit: false });
  const revision = (id: string, n: number) => stateUrl({ ...state, topic: "events", layer: "ALL", eventStatus: "all", severity: "", query: "", searchKind: "", record: id, revision: String(n), browserPages: 1, autoSelect: true, timeExplicit: false });
  const scope = (to: ListedKind | "REVISIONS" | "", query: string) => stateUrl({ ...state, query, searchKind: to, browserPages: 1, autoSelect: true, eventStatus: "current", severity: "" });
  const excerpt = (match: Match) => {
    const parts = matchExcerpt(match);
    return parts ? html`<p class="feed-item__match">${parts.map(part => part.hit ? html`<mark>${part.text}</mark>` : part.text)}</p>` : nothing;
  };
  function hitRow(hit: V1SearchHit) {
    if (hit.event) {
      const e = hit.event;
      const props: FeedItemProps = {
        title: hit.title || "Untitled report", href: report(hit.id, hit.kind === "MESH_NODE"), place: hit.detail || undefined,
        severity: hit.kind === "MESH_NODE" ? undefined : { tone: ["SEVERE", "EXTREME"].includes(e.severity) ? "alarm" : e.severity === "MODERATE" ? "elevated" : "muted", label: humanize(e.severity) },
        tags: [hit.kind === "MESH_NODE" ? humanize(e.category || "node") : typeLabel(e.layer), humanize(e.status)],
        // A hit carries when the source last reported, not when Grid received it: say that.
        when: e.observedAt ? `Reported ${relativeTime(e.observedAt).replace("Just now", "just now")}` : undefined,
      };
      return feedItem(props, excerpt(hit.match));
    }
    if (hit.kind === "ROAD") return feedItem({ title: [hit.title, hit.detail].filter(Boolean).join(" · "), href: page("roads"), source: "Conditions, chain control and work on the Roads page" });
    if (hit.kind === "CAMERA") return feedItem({ title: hit.title, href: page("cameras"), place: hit.detail || undefined, source: "Live view on the Road cameras page" });
    // A scanner feed plays on Broadcastify; the Scanner feeds page says what each channel carries.
    return feedItem({ title: hit.title, href: page("scanners"), place: hit.detail || undefined, source: "Listen from the Scanner feeds page" },
      httpUrl(hit.url) ? html`<p class="feed-item__match"><a href=${httpUrl(hit.url)} target="_blank" rel="noopener">Open on Broadcastify</a></p>` : nothing);
  }
  function listRow(row: Row) {
    const mesh = row.report.layer === "MESH";
    if (row.history) {
      // The report as it read at its first matching revision, opened at that revision.
      // Its severity and status were that revision's, not today's, so the row leaves them out.
      const h = row.history, props = reportFeedProps(row.report, revision(row.report.id, h.first));
      return feedItem({ ...props, severity: undefined, tags: [typeLabel(row.report.layer)], received: undefined, receivedAt: undefined, when: `${revisionSpan(h.first, h.last, h.matching)} · ${h.last === h.first ? "" : "last "}${regionalTime(h.lastAt)}` }, excerpt(row.match));
    }
    const props = reportFeedProps(row.report, report(row.report.id, mesh));
    return feedItem(mesh ? { ...props, severity: undefined, tags: [humanize(row.report.category || "node"), humanize(row.report.status)] } : props, excerpt(row.match));
  }

  // The revision history is searched whole: from before Grid kept anything to now. "Now" is
  // taken at each new question, so every page of one list asks about the same span.
  const span = () => ({ from: "1970-01-01T00:00:00.000Z", to: new Date(Date.now() + 3600000).toISOString() });
  let everything = span();
  let run = 0, request = new AbortController(), timer = 0;
  signal.addEventListener("abort", () => { request.abort(); clearTimeout(timer); });
  /** One more page of the full list, onto `from` (nothing, for a new question). */
  async function listPage(query: string, from: Listing | null): Promise<Listing> {
    if (kind === "REVISIONS") {
      const response = await data(client.listHistory({ place: state.place, ...everything, pageSize: 50, geometryFormat: "NONE", collapse: "event", ...searchParams(query), ...(from?.token ? { pageToken: from.token } : {}) }, { signal: request.signal }));
      const rows = [...new Map([...(from?.rows ?? []), ...response.collapsed.map(c => ({ report: c.first.event, match: c.first.match, history: { first: c.first.revision, last: c.lastRevision, lastAt: c.lastObservedAt, matching: c.matchingRevisions } }))].map(row => [row.report.id, row])).values()];
      return { rows, token: response.nextPageToken, pages: (from?.pages ?? 0) + 1, total: response.totalMatches, since: response.search?.since ?? null };
    }
    const response = await data(client.listEvents({
      place: state.place, layer: [...kindLayers(kind as ListedKind)], status: ["ACTIVE", "SCHEDULED", "RESOLVED", "EXPIRED"],
      pageSize: 50, geometryFormat: "NONE", ...searchParams(query), ...(from?.token ? { pageToken: from.token } : {}),
    } as EventQuery, { signal: request.signal }));
    // The service orders a search newest first; keep its order, one row per report.
    const rows = [...new Map([...(from?.rows ?? []), ...response.events.map(e => ({ report: e, match: response.matches[e.id] }))].map(row => [row.report.id, row])).values()];
    return { rows, token: response.nextPageToken, pages: (from?.pages ?? 0) + 1, total: response.totalMatches, since: response.search?.since ?? null };
  }
  /** Ask for the text in the box. An answer to older text is dropped and its request cancelled. */
  async function ask(pages = 1) {
    const query = (state.query || "").trim(), mine = ++run;
    request.abort(); request = new AbortController();
    everything = span();
    // What the URL says is loaded follows what this question loads.
    const loaded = (n: number) => { state.browserPages = n; history.replaceState(history.state, "", stateUrl(state)); };
    if (!query) {
      kind = ""; state.searchKind = ""; loaded(1);
      return void store.set({ asked: "", searching: false, error: "", result: null, listing: null, loadingMore: false, pageError: "" });
    }
    store.set({ searching: true, error: "", loadingMore: false, pageError: "" });
    try {
      if (kind) {
        let listing = await listPage(query, null);
        while (listing.token && listing.pages < pages && !signal.aborted && mine === run) listing = await listPage(query, listing);
        if (signal.aborted || mine !== run) return;
        store.set({ asked: query, searching: false, listing });
        loaded(listing.pages);
      } else {
        const result = await data(client.search({ q: query, qTyping: true, place: state.place, kind: [...finderKinds], limit: PER_KIND }, { signal: request.signal }));
        if (signal.aborted || mine !== run) return;
        store.set({ asked: query, searching: false, result });
      }
    } catch (error) {
      if (signal.aborted || mine !== run) return;
      // Not answered is an error on the page, never "nothing matches".
      store.set({ asked: query, searching: false, result: null, listing: null, error: searchFailure(error, query) });
      loaded(1);
    }
  }
  async function loadMore() {
    // Not while a new question is out or about to be: the rows on screen answer the old text.
    const s = store.get(), mine = run;
    if (s.loadingMore || s.searching || !s.listing?.token || s.query.trim() !== s.asked) return;
    store.set({ loadingMore: true, pageError: "" });
    try {
      const listing = await listPage(s.asked, s.listing);
      if (signal.aborted || mine !== run) return;
      store.set({ listing });
      state.browserPages = listing.pages;
      history.replaceState(history.state, "", stateUrl(state));
    } catch { if (!signal.aborted && mine === run) store.set({ pageError: "More could not load. Try again; the results shown are kept." }); }
    finally { if (!signal.aborted && mine === run) store.set({ loadingMore: false }); }
  }
  const typed = (query: string) => {
    store.set({ query });
    state.query = query.trim().slice(0, MAX_QUERY);
    state.browserPages = 1;
    // A page still loading for the old text is no longer wanted.
    run++; request.abort(); request = new AbortController();
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (signal.aborted) return;
      history.replaceState(history.state, "", stateUrl(state));
      void ask();
    }, SEARCH_DELAY_MS);
  };

  region($("content"), store, s => {
    const kind = current();
    const answer = !kind && s.result ? finderAnswer(s.result) : undefined;
    const listing = kind ? s.listing : null;
    const empty = answer?.empty && !answer.unsearched ? finderEmpty(s.asked, s.result?.search.since)
      : kind && listing && !listing.rows.length ? (kind === "REVISIONS" ? historyEmpty(s.asked, listing.since) : listEmpty(kind, s.asked, listing.since)) : undefined;
    const status = s.searching ? "Searching…" : s.error ? "Search unavailable"
      : kind && listing ? (kind === "REVISIONS" ? historyCount : (c: { loaded: number; more: boolean; total: number | null }) => matchCount({ ...kindNoun(kind), ...c }))({ loaded: listing.rows.length, more: !!listing.token, total: listing.total })
      : answer?.summary || (empty ? "0 matches" : "");
    return html`
      ${pageHero({ kicker: "Ebbetts Pass corridor", title: "Search", lead: "Find a report, a mesh node, a road, a camera or a scanner feed by name or by words in it." })}
      <form class="finder-form" role="search" aria-label="Search the corridor" @submit=${(event: Event) => { event.preventDefault(); clearTimeout(timer); history.replaceState(history.state, "", stateUrl(state)); void ask(); }}>
        ${searchField({ id: "finder-search", label: "Search the corridor", value: s.query, placeholder: "A road, a fire, a node, a camera…", shortcut: "/", onInput: typed })}
      </form>
      <p id="finder-status" class="meta finder-status" role="status">${status}</p>
      ${kind && s.asked ? html`<p class="finder-scope">${kind === "REVISIONS" ? html`<strong>Revision history</strong> · ` : nothing}${moreLink(scope("", s.asked), "Best matches of every kind")}</p>` : nothing}
      ${s.error ? callout(s.error, { tone: "brass" }) : nothing}
      ${answer?.unsearched ? callout(answer.unsearched, { tone: "brass" }) : nothing}
      ${!s.asked && !s.searching && !s.error ? html`<div class="finder-help"><p>Type a road (any way: “hwy 4”, “SR 4”), a fire or a node by name, the start of a node’s public key, or words from a report (“chain control”, “tree work”). Every word must match; put words in quotes to keep them together. Reports are searched whether current or past, as they read now; after a search, “Search in revision history” also looks through every earlier version.</p></div>` : nothing}
      ${empty ? html`<div class="browser-empty"><h2>${empty.title}</h2><p>${empty.body}</p></div>` : nothing}
      ${answer ? html`<div class="finder-results">${repeat(answer.groups, group => group.kind, group => html`
        <section class="finder-group" aria-labelledby=${`finder-${group.kind}`}>
          <header class="finder-group__head"><h2 id=${`finder-${group.kind}`}>${group.title}</h2>${group.more ? html`<span class="meta">${group.more}</span>` : nothing}</header>
          <div class="feed">${repeat(group.hits, hit => hit.kind + ":" + hit.id, hitRow)}</div>
          ${group.more && (group.kind === "EVENT" || group.kind === "MESH_NODE") ? html`<p class="finder-group__more">${moreLink(scope(group.kind, s.asked), allOfKind(group.kind, group.total))}</p>` : nothing}
        </section>`)}</div>` : nothing}
      ${!kind && s.asked && !s.error && !s.searching ? html`<p class="finder-history">${moreLink(scope("REVISIONS", s.asked), "Search in revision history")}<span class="meta">Every stored version of a report, including wording a source has since changed.</span></p>` : nothing}
      ${listing?.rows.length ? html`<div class="finder-results">
        <section class="finder-group" aria-labelledby="finder-listed">
          <h2 id="finder-listed" class="sr-only">${kind === "REVISIONS" ? "Reports with a matching revision, latest match first" : `${kind === "MESH_NODE" ? "Mesh nodes" : "Reports"}, newest first`}</h2>
          <div id="finder-list" class="feed">${repeat(listing.rows, row => row.report.id, listRow)}</div>
          <sierra-load-more class="browser-pagination" .props=${{
            // Pages are capped (the URL restores at most MAX_PAGES); past that, more words are the way in.
            hasMore: !!listing.token && listing.pages < MAX_PAGES,
            loading: s.loadingMore,
            error: s.pageError || undefined,
            label: "Load more",
            endLabel: listing.token ? `Showing the first ${listing.rows.length.toLocaleString("en-US")}. Add a word to narrow the search.` : "All matches loaded.",
          } satisfies LoadMoreProps} @load-more=${loadMore}></sierra-load-more>
        </section></div>` : nothing}`;
  }, { signal });
  focusOnKey("/", () => document.getElementById("finder-search"), signal);
  await ask(state.browserPages || 1);
}
