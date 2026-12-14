/**
 * What a gateway hears: for one gateway radio (`?gateway=<key>`), a map of
 * the repeaters it receives directly, their list, and the prefixes that name
 * no node. Without a gateway it is the list of gateways to choose from. Every
 * word, and every line on the map, is decided in `mesh-reach.ts`; this file
 * reads the API and renders. Which gateways hear a node is in that node's own
 * report (`event-detail.ts`), where an old `?node=` link is sent.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { changeView, stateUrl } from "../state";
import { fmt } from "../render";
import { nodeReportUrl } from "./mesh";
import { navigate } from "@sierragridteam/design-system/lib/app";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing } from "@sierragridteam/design-system/lib/template";
import { badge, callout, card, segmented } from "@sierragridteam/design-system/lib/ui";
import { createGeoMap, type SierraGeoMap } from "@sierragridteam/design-system/lib/geo-map";
import { reporting, type Delivery, type Read } from "../mesh-packets";
import { strengthTone } from "../mesh-fleet";
import { recordWarning } from "../mesh-messages";
import {
  ABOUT, GATEWAY_LEAD, HOW_TO_READ, NONE_REPORTING, PREFIXES_SHOWN, answerWords, drawnText, gatewayChoices, gatewayPage, heardFromView, mapFeatures, nodeKey, placeIndex, readWithRetry, windowText,
  type Answer, type GatewayHears, type HeardFrom, type HeardPrefix, type Placed,
} from "../mesh-reach";

type Page = {
  heard: Answer<HeardFrom>;
  /** Where nodes are, and how far that was read (`places.read`). `null` while it is read. */
  places: Placed | null;
  delivery: Read<Delivery>;
  readAt: number;
};

export async function mount(ctx: Context) {
  const { state, client, $, signal } = ctx;
  // Which gateways hear a node is in the node's report now: an old link to it lands there.
  if (state.node) return void navigate(nodeReportUrl(state, state.node), { replace: true });
  const gateway = state.gateway || "";
  const store = createStore<Page>({ heard: { state: "loading" }, places: null, delivery: { state: "loading" }, readAt: 0 });
  const gatewayUrl = (key: string) => stateUrl({ ...changeView(state, "reach"), gateway: key, timeExplicit: false });
  const sleep = (ms: number) => new Promise<void>((done) => { const timer = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); });
  const aborted = () => signal.aborted;

  // ---- Reads ----
  // The default window is asked for (no `from`, no `to`): the answer every reader shares, and the last to be refused.
  async function loadHeard() {
    store.set({ heard: { state: "loading" } });
    const answer = await readWithRetry(() => data(client.getMeshHeardFrom({}, { signal })), { sleep, aborted, onWait: (waiting) => store.set({ heard: { state: "loading", waiting } }) });
    if (!signal.aborted) store.set({ heard: answer as Answer<HeardFrom>, readAt: Date.now() });
  }
  /** Every mesh node's shared position, from the events list read without shapes (the centroid is enough). Only a gateway's page draws a map. */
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

  // ---- The page ----
  const derived = (s: Page) => {
    const places: Placed = s.places ?? new Map();
    const view = s.heard.state === "ready" ? heardFromView(s.heard.value, places) : [];
    const rep = reporting(s.delivery, Date.now());
    const listening = { state: rep.state, reporting: rep.radios.length };
    const choices = s.heard.state === "ready" ? gatewayChoices(view, s.delivery.state === "ready" ? s.delivery.value.receivers : [], rep.state === "current" ? rep.radios.map((r) => r.id) : undefined) : [];
    return { places, view, rep, listening, choices, page: gateway ? gatewayPage(gateway, view, choices, listening) : undefined };
  };
  region($("content"), store, (s) => {
    const { view, rep, choices, page } = derived(s);
    const words = answerWords(s.heard, gateway ? "what this gateway hears" : "what the gateways hear");
    const warning = recordWarning(rep, "reach") || (rep.state === "current" && !rep.radios.length ? NONE_REPORTING : "");
    const warned = warning ? html`<div class="messages-warning reach-warning">${callout(warning, { tone: "brass", title: rep.state === "current" ? "No gateway is reporting" : "The record is not current" })}</div>` : nothing;
    const state_ = words ? html`<div class="reach-state" role="status"><p>${words.text}</p>${words.retry ? html`<button type="button" class="btn btn--outline" @click=${() => void loadHeard()}>Try again</button>` : nothing}</div>` : nothing;
    const window_ = s.heard.state === "ready" ? html`<p class="meta reach-window" id="reach-window">${windowText(s.heard.value)}</p>` : nothing;
    if (!page)
      return html`
        ${pageHero({ kicker: "SIERRA mesh · gateway radios", title: "What the gateways hear", lead: ABOUT })}
        ${warned}${state_}
        ${choices.length ? html`<ul class="reach-choices" id="reach-choices">${choices.map((c) => html`<li>
          <a class="reach-choice" href=${gatewayUrl(c.key)}><bdi>${c.name}</bdi></a>
          <span class="meta">${c.line}</span></li>`)}</ul>`
          : s.heard.state === "ready" ? html`<p class="reach-none" id="reach-none">${warning ? "No gateway is in the answer for these hours. Nothing is concluded from that." : "No gateway is in the answer for these hours, and none is listed. That is what was recorded, not “hears nobody”."}</p>` : nothing}
        ${window_}`;
    const g = page.hears;
    const others = choices.length > 1 || (choices.length === 1 && choices[0].key !== gateway);
    return html`
      ${pageHero({ kicker: "SIERRA mesh · gateway radio", title: page.title, lead: GATEWAY_LEAD })}
      ${others ? html`<div class="reach-switch">${segmented({ name: "reach-gateway", label: "Gateway", options: choices.map((c) => ({ value: c.key, label: c.name })), value: gateway, onChange: (value) => void navigate(gatewayUrl(value)) })}</div>` : nothing}
      ${warned}${state_}
      ${page.statement && s.heard.state === "ready" ? html`<div class="reach-statement" id="reach-statement"><h2>${page.statement.title}</h2><p>${page.statement.text}</p></div>` : nothing}
      ${g ? html`<div class="columns columns--wide-narrow reach-layout">
        <section class="reach-map-section" aria-label="Map of the repeaters this gateway hears">
          <ul class="mesh-legend" aria-label="Map key">
            <li><span class="mesh-key reach-key--gateway"></span>Gateway</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-pine)"></span>Strong signal</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-ochre)"></span>Fair</li>
            <li><span class="mesh-key mesh-key--line" style="--key: var(--chart-manzanita)"></span>Weak</li>
            <li><span class="mesh-key mesh-key--weight"></span>Thicker: more packets</li>
          </ul>
          <div id="reach-map" class="reach-map"></div>
          ${s.places !== null ? html`<p class="meta" id="reach-drawn">${drawnText(g, s.places)}</p>` : nothing}
          ${window_}
        </section>
        <aside class="reach-aside" aria-label="What this gateway hears">
          ${heardCard(g, s.places?.read === "failed")}
        </aside>
      </div>` : nothing}
      ${card({ variant: "panel", title: "How to read this", as: "section", class: "reach-how" },
        html`<dl class="messages-key reach-key">${HOW_TO_READ.map((k) => html`<div><dt>${k.term}</dt><dd>${k.text}</dd></div>`)}</dl>`)}
      <p class="meta reach-footnote" data-page-updated>${s.readAt ? `Read ${fmt(s.readAt)}. The figures cover whole hours and move on the hour.` : ""}</p>`;
  }, { signal });

  const prefixRow = (p: HeardPrefix) => html`<li><span><code>${p.prefix}</code> ${p.packets.toLocaleString("en-US")} ${p.packets === 1 ? "packet" : "packets"}</span><span class="meta">${p.text}</span></li>`;
  function heardCard(g: GatewayHears, lost: boolean) {
    const kicker = `${g.packets.toLocaleString("en-US")} ${g.packets === 1 ? "packet" : "packets"} in these hours`;
    return card({ variant: "panel", title: "Repeaters heard directly", kicker, as: "section", class: "reach-gateway", actions: g.at || lost ? nothing : badge("Not on the map", { tone: "muted", dot: false }) }, html`
      ${g.nodes.length ? html`<ul class="reach-list reach-list--nodes">${g.nodes.map((n) => html`<li>
        <span class="mesh-cell"><span class="mesh-dot" style=${`--key: var(--chart-${strengthTone[n.strength]})`}></span><a class="reach-pick" href=${nodeReportUrl(state, nodeKey(n.id))}><bdi>${n.name}</bdi></a></span>
        <span>${n.packets.toLocaleString("en-US")} ${n.packets === 1 ? "packet" : "packets"}${n.signal ? ` · ${n.signal}` : ""}</span>
        <span class="meta">last ${fmt(n.lastHeardAt)}${n.at || lost ? "" : ` · not drawn: ${n.where}`}</span>
      </li>`)}</ul>` : html`<p class="meta">No row of this gateway names a single repeater.</p>`}
      ${g.prefixes.length ? html`<h3 class="reach-sub">Prefixes that name no single node</h3>
        <ul class="reach-list reach-list--prefixes">${g.prefixes.slice(0, PREFIXES_SHOWN).map(prefixRow)}</ul>
        ${g.prefixes.length > PREFIXES_SHOWN ? html`<details class="report-older reach-more"><summary>Show ${g.prefixes.length - PREFIXES_SHOWN} more</summary><ul class="reach-list reach-list--prefixes">${g.prefixes.slice(PREFIXES_SHOWN).map(prefixRow)}</ul></details>` : nothing}` : nothing}
      ${g.fromSender ? html`<p class="meta reach-sender">${g.fromSender.packets.toLocaleString("en-US")} more ${g.fromSender.packets === 1 ? "packet" : "packets"} came straight from a sender, who is never known.</p>` : nothing}
      ${g.truncated ? html`<p class="meta">The service lists a gateway's 50 busiest rows; this one has more.</p>` : nothing}`);
  }

  // ---- The map: one instance; new data updates its source ----
  let map: SierraGeoMap | undefined, lastKey = "";
  store.subscribe((s) => {
    const host = ctx.root.querySelector<HTMLElement>("#reach-map");
    const g = s.heard.state === "ready" && s.places !== null ? derived(s).page?.hears : undefined;
    const features = g ? mapFeatures(g) : [];
    if (!host || !features.length) { map?.remove(); map = undefined; lastKey = ""; return; }
    const fc = { type: "FeatureCollection" as const, features };
    const key = JSON.stringify(features.map((f) => [f.properties, f.geometry.coordinates]));
    if (!map) {
      map = createGeoMap({ label: "The gateway and the repeaters it hears directly", data: fc as any, basemap: true, large: true, fitFocus: true, labels: true, featureList: false, card: (f) => mapCard(f.properties ?? {}) });
      host.replaceChildren(map);
    } else if (key !== lastKey) map.data = fc as any;
    lastKey = key;
  }, { signal });
  signal.addEventListener("abort", () => { map?.remove(); map = undefined; });

  /** The card over the map is a label: what was clicked, in a line. The facts are in the list, once. */
  function mapCard(p: Record<string, any>) {
    return html`<div class="mesh-card reach-card"><p class="mesh-card__title"><bdi>${p.label}</bdi></p>${p.description ? html`<p class="meta">${p.description}</p>` : nothing}</div>`;
  }

  // ---- Start: the page is up at once; each read fills in, and a busy service is waited for without holding the page ----
  void loadHeard(); void loadDelivery();
  if (gateway) void loadPlaces(); else store.set({ places: placeIndex([], "read") });
}
