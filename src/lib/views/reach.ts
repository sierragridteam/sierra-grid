/**
 * Who the gateways hear: a map of the repeaters each gateway radio receives
 * directly, the prefixes that name no node listed beside it, and for a chosen
 * node which gateways hear its announcements. Every word, and every line on
 * the map, is decided in `mesh-reach.ts`; this file reads the API and renders.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { stateUrl } from "../state";
import { fmt } from "../render";
import { meshPages } from "../mesh-section";
import { urlState } from "@sierragridteam/design-system/lib/app";
import { param } from "@sierragridteam/design-system/lib/url-state";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { badge, callout, card, closeLink, moreLink, stat } from "@sierragridteam/design-system/lib/ui";
import { createGeoMap, type SierraGeoMap } from "@sierragridteam/design-system/lib/geo-map";
import { reporting, type Delivery, type Read } from "../mesh-packets";
import { recordWarning } from "../mesh-messages";
import { strengthTone } from "../mesh-fleet";
import {
  ABOUT, INFERENCE, NONE_REPORTING, absentGateways, advertWindowText, announcedStat, answerWords, drawnText, heardFromView, heardStats, mapFeatures, nodeKey, placeIndex, reachCount, reachOfView, reachRows, readWithRetry, windowText,
  type AdvertReach, type Answer, type GatewayHears, type HeardFrom, type Placed, type ReachOf, type ReachView,
} from "../mesh-reach";

const selectionSchema = { node: param.string("") };
const isKey = (value: string) => /^[0-9a-f]{64}$/.test(value);
type Page = {
  heard: Answer<HeardFrom>; adverts: Answer<AdvertReach>;
  /** Where nodes are, and how far that was read (`places.read`). `null` while it is read. */
  places: Placed | null;
  delivery: Read<Delivery>;
  selected: string; reachOf: Answer<ReachOf> | { state: "none" };
  readAt: number;
};

export async function mount(ctx: Context) {
  const { state, client, $, signal } = ctx;
  const store = createStore<Page>({ heard: { state: "loading" }, adverts: { state: "loading" }, places: null, delivery: { state: "loading" }, selected: "", reachOf: { state: "none" }, readAt: 0 });
  const nodeReport = (id: string) => stateUrl({ ...state, topic: "events", layer: "MESH", eventStatus: "current", record: id, revision: "", node: "", compare: "", autoSelect: true, timeExplicit: false });
  const sleep = (ms: number) => new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); });
  const aborted = () => signal.aborted;

  // ---- Reads ----
  // The default window is asked for (no `from`, no `to`): the answer every reader shares, and the last to be refused.
  async function loadHeard() {
    store.set({ heard: { state: "loading" } });
    const answer = await readWithRetry(() => data(client.getMeshHeardFrom({}, { signal })), { sleep, aborted, onWait: (waiting) => store.set({ heard: { state: "loading", waiting } }) });
    if (!signal.aborted) store.set({ heard: answer as Answer<HeardFrom>, readAt: Date.now() });
  }
  async function loadAdverts() {
    store.set({ adverts: { state: "loading" } });
    const answer = await readWithRetry(() => data(client.getMeshAdvertReach({}, { signal })), { sleep, aborted, onWait: (waiting) => store.set({ adverts: { state: "loading", waiting } }) });
    if (!signal.aborted) store.set({ adverts: answer as Answer<AdvertReach> });
  }
  /** Every mesh node's shared position, from the events list read without shapes (the centroid is enough). */
  async function loadPlaces() {
    try {
      const found: Parameters<typeof placeIndex>[0] = [];
      let token = "";
      for (let page = 0; page < 12; page++) {
        const r = await data(client.listEvents({ layer: ["MESH"], pageSize: 200, geometryFormat: "NONE", ...(token ? { pageToken: token } : {}) } as any, { signal }));
        if (signal.aborted) return;
        found.push(...(r.events as any));
        token = r.nextPageToken;
        if (!token) break;
      }
      // Stopped with pages left: a node missing from the list may still have a position, and is not said to share none.
      store.set({ places: placeIndex(found, token ? "partial" : "read") });
    } catch { if (!signal.aborted) store.set({ places: placeIndex([], "failed") }); }
  }
  async function loadDelivery() {
    try {
      const d = await data(client.getMeshDelivery({ bucket: "WINDOW" }, { signal }));
      if (!signal.aborted) store.set({ delivery: { state: "ready", value: d } });
    } catch { if (!signal.aborted) store.set({ delivery: { state: "failed" } }); }
  }

  // ---- The chosen node ----
  let selection: ReturnType<typeof urlState<typeof selectionSchema>> | undefined, run = 0;
  /** What is selected on the map, by feature id: the chosen node, or a line or gateway the reader clicked. */
  let chosenId: string | undefined;
  /** The control that opened the chosen node, as a selector: "Close this node" gives the focus back to it. */
  let opener = "";
  function select(key: string, focus = true) {
    if (!selection) return;
    const now = selection.get();
    if (key === now.node) return;
    const closing = !key && !!now.node;
    const url = selection.href({ node: key });
    if (url !== location.pathname + location.search)
      history.pushState({ ...(history.state ?? {}), index: (Number(history.state?.index) || 0) + 1, scrollX, scrollY }, "", url);
    wantsFocus = focus && !!key;
    selection.set({ node: key });
    if (closing) return void requestAnimationFrame(() => {
      if (signal.aborted) return;
      // Where the reader came from; failing that the node's row, then the panel that now says "choose a node".
      const back = (opener && ctx.root.querySelector<HTMLElement>(opener)) || ctx.root.querySelector<HTMLElement>(`#reach-rows .reach-pick[data-key="${now.node}"]`) || ctx.root.querySelector<HTMLElement>("#reach-of-title");
      opener = "";
      back?.focus();
    });
    focusPanel();
  }
  /**
   * The chosen node's answer takes the focus, so a keyboard or screen reader lands on it; on a narrow screen it is
   * scrolled to as well. It is a new element once the answer has loaded, so it is focused again then, unless the reader has moved on.
   */
  let wantsFocus = false;
  const focusPanel = () => requestAnimationFrame(() => {
    if (signal.aborted || !wantsFocus) return;
    const title = ctx.root.querySelector<HTMLElement>("#reach-of-title"), active = document.activeElement;
    if (active === document.body || active?.classList.contains("reach-pick") || active?.closest(".reach-of") || active?.closest("sierra-geo-map")) title?.focus({ preventScroll: !matchMedia("(max-width: 1099px)").matches });
  });
  async function open(key: string) {
    const mine = ++run, node = isKey(key) ? key : "";
    state.node = node;
    chosenId = node ? `node:meshcore:${node}` : chosenId?.startsWith("node:") ? undefined : chosenId;
    if (!node) return void store.set({ selected: "", reachOf: { state: "none" } });
    store.set({ selected: node, reachOf: { state: "loading" } });
    // A choice the reader has left stops asking: its wait is not slept through and read again.
    const answer = await readWithRetry(() => data(client.getMeshReachOf({ node }, { signal })), { sleep, aborted: () => signal.aborted || mine !== run, onWait: (waiting) => { if (mine === run) store.set({ reachOf: { state: "loading", waiting } }); } });
    if (!signal.aborted && mine === run) { store.set({ reachOf: answer as Answer<ReachOf> }); focusPanel(); }
  }

  // ---- The page ----
  const derived = (s: Page) => {
    const places: Placed = s.places ?? new Map();
    const view = s.heard.state === "ready" ? heardFromView(s.heard.value, places) : [];
    const rows = s.adverts.state === "ready" ? reachRows(s.adverts.value, places) : [];
    const reach = s.reachOf.state === "ready" ? reachOfView(s.reachOf.value, places) : undefined;
    return { places, view, rows, reach };
  };
  region($("content"), store, (s) => {
    const { view, rows, reach } = derived(s);
    const rep = reporting(s.delivery, Date.now());
    const heardWords = answerWords(s.heard, "who each gateway hears"), advertWords = answerWords(s.adverts, "whose announcements were recorded");
    const listening = { state: rep.state, reporting: rep.radios.length };
    const ready = s.heard.state === "ready", figures = heardStats(view, listening);
    const announced = s.adverts.state === "ready" ? announcedStat(s.adverts.value, listening) : undefined;
    const absent = ready && s.delivery.state === "ready" ? absentGateways(view, s.delivery.value.receivers, rep.state === "current" ? rep.radios.map((r) => r.id) : undefined) : [];
    const dash = heardWords ? (s.heard.state === "loading" ? "…" : "Not known") : "";
    const warning = recordWarning(rep, "reach") || (rep.state === "current" && !rep.radios.length ? NONE_REPORTING : "");
    const lost = s.places?.read === "failed";
    return html`
      ${pageHero({ kicker: "SIERRA mesh · gateway radios", title: "Who the gateways hear", lead: ABOUT, actions: meshPages(state, "reach") })}
      ${warning ? html`<div class="messages-warning reach-warning">${callout(warning, { tone: "brass", title: rep.state === "current" ? "No gateway is reporting" : "The record is not current" })}</div>` : nothing}
      <div class="stats stats--compact reach-stats">
        ${stat({ label: "Gateways with a record", value: dash || figures.gateways.value, sub: dash ? heardWords!.text : figures.gateways.sub })}
        ${stat({ label: "Repeaters heard directly", value: dash || figures.nodes.value, sub: dash ? "" : figures.nodes.sub })}
        ${stat({ label: "Nodes announced", value: announced ? announced.value : s.adverts.state === "loading" ? "…" : "Not known", sub: announced ? announced.sub : advertWords?.text ?? "" })}
      </div>
      <p class="meta reach-window" id="reach-window">${ready ? `Who hears whom: ${windowText((s.heard as { value: HeardFrom }).value)}` : ""}</p>
      <div class="columns columns--wide-narrow reach-layout">
        <section class="reach-map-section" aria-label="Map of who the gateways hear">
          <ul class="mesh-legend" aria-label="Map key">
            <li><span class="mesh-key reach-key--gateway"></span>Gateway</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-pine)"></span>Heard directly, strong signal</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-ochre)"></span>Fair</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-manzanita)"></span>Weak</li>
            <li><span class="mesh-key mesh-key--weight"></span>Thicker: more packets</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-lupine)"></span>Chosen node heard by a gateway (not the route)</li>
          </ul>
          <div class="reach-map-frame">
            ${heardWords ? html`<div class="reach-map__state" role="status"><p>${heardWords.text}</p>${heardWords.retry ? html`<button type="button" class="btn btn--outline" @click=${() => void loadHeard()}>Try again</button>` : nothing}</div>` : nothing}
            <div id="reach-map" class="reach-map" ?hidden=${!!heardWords}></div>
          </div>
          ${ready && s.places !== null ? html`<p class="meta" id="reach-drawn">${drawnText(view, s.places)}</p>` : nothing}
        </section>
        <aside class="reach-aside" aria-label="The chosen node">
          ${reachPanel(s, reach)}
        </aside>
      </div>
      ${view.length || absent.length ? html`<section class="reach-gateways" aria-label="What each gateway hears">
        <p class="meta reach-inference" id="reach-inference">${INFERENCE}</p>
        <div class="reach-gateways__grid">
          ${repeat(view, (g) => g.id, (g) => gatewayPanel(g, s.selected, lost))}
          ${absent.length ? card({ variant: "panel", title: "Gateways with no record here", as: "section", class: "reach-absent" },
            html`<ul class="reach-list">${absent.map((a) => html`<li><strong><bdi>${a.name}</bdi></strong><span class="meta">${a.text}</span></li>`)}</ul>`) : nothing}
        </div>
      </section>` : nothing}
      ${card({ variant: "panel", title: "Nodes whose announcements were heard", kicker: s.adverts.state === "ready" ? reachCount(s.adverts.value, announced?.known ?? true) : "Announcements", as: "section", class: "reach-nodes" },
        advertWords ? html`<div role="status"><p class="meta">${advertWords.text}</p>${advertWords.retry ? html`<button type="button" class="btn btn--outline" @click=${() => void loadAdverts()}>Try again</button>` : nothing}</div>`
        : !rows.length ? html`<p class="meta" id="reach-adverts-window">${advertWindowText((s.adverts as { value: AdvertReach }).value)}</p>`
        : html`<p class="meta">An announcement names its node for certain. Choose one to see which gateways heard it. A node that is missing was not necessarily out of reach.</p>
          <p class="meta" id="reach-adverts-window">${advertWindowText((s.adverts as { value: AdvertReach }).value)}</p>
          ${lost ? html`<p class="meta" id="reach-rows-places">Where the nodes are could not be read, so none of them is on the map. That is not “shares no position”.</p>` : nothing}
          <div class="table-scroll"><table class="table table--cards table--fields reach-table">
            <thead><tr><th scope="col">Node</th><th scope="col">Heard by</th><th scope="col">Announcements</th><th scope="col">Fewest hops</th><th scope="col">Last heard</th></tr></thead>
            <tbody id="reach-rows">${repeat(rows, (r) => r.id, (r) => html`<tr class=${r.key === s.selected ? "is-selected" : ""}>
              <th scope="row"><a class="reach-pick" href=${selection?.href({ node: r.key }) ?? "#"} data-key=${r.key} aria-current=${r.key === s.selected ? "true" : "false"} @click=${pick(r.key)}><bdi>${r.name}</bdi></a>${r.placed || s.places === null || lost ? nothing : html` <span class="mesh-beyond" title=${r.where}>not on the map</span>`}</th>
              <td data-label="Heard by">${r.gateways}</td>
              <td data-label="Announcements">${r.adverts.toLocaleString("en-US")}</td>
              <td data-label="Fewest hops">${r.hops}</td>
              <td data-label="Last heard">${fmt(r.lastHeardAt)}</td>
            </tr>`)}</tbody></table></div>`)}
      <p class="meta reach-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. The figures cover whole hours and move on the hour.` : ""} A gateway records only while its host is not using it, so a missing line is not a missing link.</p>`;
  }, { signal });

  const pick = (key: string) => (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const from = event.currentTarget as HTMLElement, gateway = from.closest<HTMLElement>("[data-gateway]")?.dataset.gateway;
    opener = gateway ? `[data-gateway="${gateway}"] .reach-pick[data-key="${key}"]` : `#reach-rows .reach-pick[data-key="${key}"]`;
    select(key);
  };

  function reachPanel(s: Page, reach: ReachView | undefined) {
    if (!s.selected)
      return card({ variant: "panel", title: "A node's reach", kicker: "Choose a node", as: "section", class: "reach-of" },
        html`<p id="reach-of-title" tabindex="-1">Choose a node on the map or in the lists to see which gateways hear its announcements, and through how many repeaters.</p>`);
    const close = closeLink(selection?.href({ node: "" }) ?? "?", { label: "Close this node", onClose: () => select("", false) });
    const words = answerWords(s.reachOf as Answer<ReachOf>, "this node's reach");
    if (words || !reach)
      return card({ variant: "panel", title: "A node's reach", kicker: "Chosen node", as: "section", class: "reach-of", actions: close },
        html`<div role="status"><p id="reach-of-title" tabindex="-1">${words?.text ?? ""}</p>${words?.retry ? html`<button type="button" class="btn btn--outline" @click=${() => void open(s.selected)}>Try again</button>` : nothing}</div>`);
    return card({ variant: "panel", title: reach.name, kicker: "Announcements heard", as: "section", class: "reach-of", actions: close }, html`
      <p id="reach-of-title" class="reach-of__answer" tabindex="-1">${reach.title}</p>
      ${reach.gateways.length ? html`<ul class="reach-list">${reach.gateways.map((g) => html`<li><strong><bdi>${g.name}</bdi></strong><span>${g.hops} · ${g.adverts.toLocaleString("en-US")} ${g.adverts === 1 ? "announcement" : "announcements"}</span><span class="meta">last ${fmt(g.lastHeardAt)}</span></li>`)}</ul>` : nothing}
      ${reach.lines.map((line) => html`<p class="meta">${line}</p>`)}
      <p class="meta">${s.reachOf.state === "ready" ? windowText(s.reachOf.value) : ""}</p>
      ${moreLink(nodeReport(reach.id), "This node's report")}`);
  }

  function gatewayPanel(g: GatewayHears, selected: string, lost: boolean) {
    return html`<div class="reach-gateway-cell" data-gateway=${nodeKey(g.id)}>${card({ variant: "panel", title: g.name, kicker: "Hears directly", as: "section", class: "reach-gateway", actions: g.at || lost ? nothing : badge("Not on the map", { tone: "muted", dot: false }) }, html`
      <p class="meta">${g.packets.toLocaleString("en-US")} ${g.packets === 1 ? "packet" : "packets"} in these hours, by the last repeater each came through.</p>
      ${g.nodes.length ? html`<ul class="reach-list reach-list--nodes">${g.nodes.map((n) => html`<li>
        <span class="mesh-cell"><span class="mesh-dot" style=${`--key: var(--chart-${strengthTone[n.strength]})`}></span><a class="reach-pick" href=${selection?.href({ node: nodeKey(n.id) }) ?? "#"} data-key=${nodeKey(n.id)} aria-current=${nodeKey(n.id) === selected ? "true" : "false"} @click=${pick(nodeKey(n.id))}><bdi>${n.name}</bdi></a></span>
        <span>${n.packets.toLocaleString("en-US")} ${n.packets === 1 ? "packet" : "packets"}${n.signal ? ` · ${n.signal}` : ""}</span>
        <span class="meta">last ${fmt(n.lastHeardAt)}${n.at || lost ? "" : ` · not drawn: ${n.where}`}</span>
      </li>`)}</ul>` : html`<p class="meta">No row of this gateway names a single node.</p>`}
      ${g.prefixes.length ? html`<h3 class="reach-sub">Prefixes that name no single node</h3>
        <p class="meta">A packet carries only the first bytes of a repeater's key. These are listed, not drawn.</p>
        <ul class="reach-list reach-list--prefixes">${g.prefixes.map((p) => html`<li><span><code>${p.prefix}</code> ${p.packets.toLocaleString("en-US")} ${p.packets === 1 ? "packet" : "packets"}</span><span class="meta">${p.text}</span></li>`)}</ul>` : nothing}
      ${g.fromSender ? html`<p class="meta reach-sender">${g.fromSender.packets.toLocaleString("en-US")} ${g.fromSender.packets === 1 ? "packet" : "packets"} came straight from the sender, with no repeater between. Who sent them is never known.</p>` : nothing}
      ${g.notes.map((note) => html`<p class="meta">${note}</p>`)}`)}</div>`;
  }

  // ---- The map: one instance; new data updates its sources ----
  let map: SierraGeoMap | undefined, lastKey = "";
  store.subscribe((s) => {
    const host = ctx.root.querySelector<HTMLElement>("#reach-map");
    if (!host || s.heard.state !== "ready" || s.places === null) { if (map && s.heard.state !== "ready") { map.remove(); map = undefined; lastKey = ""; } return; }
    const { places, view, rows, reach } = derived(s);
    const features = mapFeatures(view, rows, places, reach);
    const fc = { type: "FeatureCollection" as const, features };
    const key = JSON.stringify(features.map((f) => [f.properties, f.geometry.coordinates]));
    const index = chosenId ? features.findIndex((f) => f.properties.id === chosenId) : -1;
    if (!features.length) { map?.remove(); map = undefined; lastKey = ""; return; }
    if (!map) {
      map = createGeoMap({ label: "Gateways and the nodes they hear directly", data: fc as any, basemap: true, large: true, fitFocus: features.some((f) => f.properties.focus), labels: true, featureList: false,
        selected: index >= 0 ? index : undefined, card: (f) => mapCard(f.properties ?? {}) });
      host.replaceChildren(map);
      map.addEventListener("feature-select", (event) => {
        const p = (event as CustomEvent).detail.feature.properties ?? {};
        chosenId = p.id;
        if (p.kind === "node") opener = "";
        if (p.kind === "node") select(nodeKey(String(p.node)), false);
      }, { signal });
      map.addEventListener("feature-clear", () => { chosenId = undefined; }, { signal });
    } else if (key !== lastKey) {
      map.data = fc as any;
      map.selected = index >= 0 ? index : undefined;
    } else map.update({ selected: index >= 0 ? index : undefined });
    lastKey = key;
  }, { signal });
  signal.addEventListener("abort", () => { map?.remove(); map = undefined; });

  /** The card over the map is a label: what was clicked, in a line. The facts are in the panel and the lists, once. */
  function mapCard(p: Record<string, any>) {
    return html`<div class="mesh-card reach-card"><p class="mesh-card__title"><bdi>${p.label}</bdi></p>${p.description ? html`<p class="meta">${p.description}</p>` : nothing}</div>`;
  }

  // ---- Start: the page is up at once; each read fills in, and a busy service is waited for without holding the page ----
  selection = urlState(selectionSchema, { signal });
  selection.subscribe((to) => { void open(to.node); }, { signal });
  void open(selection.get().node);
  void loadHeard(); void loadAdverts(); void loadPlaces(); void loadDelivery();
}
