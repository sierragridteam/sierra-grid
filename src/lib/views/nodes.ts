/**
 * Every node the mesh is known to have here, and the ones beyond it that a
 * node here exchanges packets with: a row a node, each opening its own page.
 * What needs attention stands first.
 */
import type { Context } from "../context";
import { data } from "../context";
import { pageHero } from "../hero";
import { fmt } from "../render";
import { nodeUrl } from "../state";
import { loadFleetArchives, mergeArchives } from "../fleet";
import { ageText, attention, LAYERS_STALE_MS, lastActive, layerClock, nodeTone, readLayers, type Attention, type MeshLink, type MeshNode } from "../mesh-fleet";
import { nameText } from "../mesh-messages";
import { telemetrySeries } from "../mesh-telemetry";
import { createStore, region } from "@sierragridteam/design-system/lib/region";
import { html, nothing, repeat } from "@sierragridteam/design-system/lib/template";
import { callout, card, sparkline } from "@sierragridteam/design-system/lib/ui";
import { defineSparkline } from "@sierragridteam/design-system/lib/sparkline";
import type { V1MeshTelemetryArchive } from "@sierragridteam/sdk";

const DAYS = 7, DAY = 86_400_000, REFRESH_MS = 60_000;
type Page = { nodes: MeshNode[]; links: MeshLink[]; linksFailed: boolean; state: "loading" | "ready" | "failed"; archives: Map<string, V1MeshTelemetryArchive>; archivesLoading: boolean; archivesFailed: Set<string>; readAt: number; linksAt: number; stale: boolean; sourceStale: boolean; now: number };

export async function mountNodes(ctx: Context) {
  defineSparkline();
  const { client, state, $, signal } = ctx;
  const store = createStore<Page>({ nodes: [], links: [], linksFailed: false, state: "loading", archives: new Map(), archivesLoading: true, archivesFailed: new Set(), readAt: 0, linksAt: 0, stale: false, sourceStale: false, now: Date.now() });
  const active = (n: MeshNode, now: number) => { const t = lastActive(n, now); return t === undefined ? "—" : `${ageText(now - t)} ago`; };
  const dot = (tone: string) => html`<span class="mesh-dot" style=${`--key: ${tone === "alarm" ? "var(--signal-orange)" : tone === "muted" ? "var(--ink-muted)" : `var(--chart-${tone})`}`}></span>`;
  const name = (n: MeshNode, tone?: string) => html`<td class="is-primary node-name">${tone ? dot(tone) : nothing}<a href=${nodeUrl(state, n.key)}><bdi>${nameText(n.name) || "A node without a name"}</bdi></a></td>`;

  region($("content"), store, (s) => {
    const here = s.nodes.filter((n) => n.inRegion), keys = new Set(here.map((n) => n.key));
    const carried = new Map<string, { links: number; packets: number }>();
    for (const l of s.links) {
      if (!keys.has(l.a) && !keys.has(l.b)) continue;
      for (const k of [l.a, l.b]) { const c = carried.get(k) ?? { links: 0, packets: 0 }; carried.set(k, { links: c.links + 1, packets: c.packets + l.observations }); }
    }
    const beyond = s.nodes.filter((n) => !keys.has(n.key) && carried.has(n.key)).sort((a, b) => carried.get(b.key)!.packets - carried.get(a.key)!.packets || a.name.localeCompare(b.name));
    const issueOf = new Map(attention(s.nodes, s.archives, s.now).map((a) => [a.node.key, a]));
    return html`
      ${pageHero({ title: "Nodes", lead: s.state === "ready" ? `${here.length} here${s.linksFailed ? "" : ` · ${beyond.length} beyond, over the last 72 hours`}` : s.state === "failed" ? "The nodes could not be read." : "Reading the mesh…" })}
      ${s.stale ? callout(`Newer readings could not be loaded. This is as of ${fmt(s.readAt)}.`, { tone: "brass" }) : s.sourceStale ? callout("The mesh source is not current: nodes and links may be out of date.", { tone: "brass" }) : s.linksAt && s.readAt - s.linksAt > LAYERS_STALE_MS ? callout(`Links could not be refreshed; they are as of ${fmt(s.linksAt)}.`, { tone: "brass" }) : nothing}
      ${s.linksFailed ? callout("Links could not be read, so the nodes beyond are not known.", { tone: "brass" }) : nothing}
      ${here.length ? html`<div class="stack">
        ${card({ variant: "panel", title: "On the corridor", as: "section", id: "here" }, hereTable(s, here, issueOf, carried))}
        ${beyond.length ? card({ variant: "panel", title: "Beyond", kicker: "Linked to a node here", as: "section", id: "beyond" }, html`<div class="table-wrap"><table class="table table--cards">
          <thead><tr><th scope="col">Node</th><th scope="col">Last active</th><th scope="col" class="is-num">Links here</th><th scope="col" class="is-num">Packets · 72 h</th></tr></thead>
          <tbody>${repeat(beyond, (n) => n.key, (n) => html`<tr>${name(n)}<td data-label="Active">${active(n, s.now)}</td><td class="is-num" data-label="Links">${carried.get(n.key)!.links}</td><td class="is-num" data-label="Packets">${carried.get(n.key)!.packets.toLocaleString("en-US")}</td></tr>`)}</tbody>
        </table></div>`) : nothing}
      </div>
      <p class="meta mesh-footnote" data-page-updated>Updated ${fmt(s.readAt)}, refreshing every minute.</p>` : nothing}`;
  }, { signal });

  function hereTable(s: Page, here: MeshNode[], issueOf: Map<string, Attention>, carried: Map<string, { links: number }>) {
    const rank = (n: MeshNode) => { const i = issueOf.get(n.key); return !i ? 2 : i.worst === "alarm" ? 0 : 1; };
    const rows = [...here].sort((a, b) => rank(a) - rank(b) || (lastActive(b, s.now) ?? 0) - (lastActive(a, s.now) ?? 0));
    return html`<div class="table-wrap"><table class="table table--cards">
      <thead><tr><th scope="col">Node</th><th scope="col">Last active</th><th scope="col">Battery · 7 d</th><th scope="col" class="is-num">Traffic · 7 d</th><th scope="col" class="is-num">Links · 72 h</th><th scope="col">Needs a look</th></tr></thead>
      <tbody id="mesh-node-rows">${repeat(rows, (n) => n.key, (n) => {
        const archive = s.archives.get(n.key), battery = archive ? telemetrySeries(archive, "batteryVolts") : undefined, traffic = archive ? telemetrySeries(archive, "packetsReceivedPerMinute").summary?.value : undefined;
        const issue = issueOf.get(n.key), waiting = s.archivesLoading && !!n.admin;
        return html`<tr>${name(n, nodeTone(n, issue, s.now))}
          <td data-label="Active">${active(n, s.now)}</td>
          <td class=${battery?.latest === undefined ? "is-blank" : ""} data-label="Battery">${battery?.latest !== undefined ? html`<span class="node-battery"><span>${battery.latest.toFixed(2)} V</span>${sparkline({ label: `${n.name} battery, 7 days`, values: battery.points.map((p) => p.value), unit: "V", decimals: 2, color: "lake", width: 120, height: 24 })}</span>` : waiting ? "…" : s.archivesFailed.has(n.key) ? "Not read" : "—"}</td>
          <td class=${traffic === undefined ? "is-num is-blank" : "is-num"} data-label="Traffic">${traffic !== undefined ? `${traffic.toFixed(0)}/min` : waiting ? "…" : s.archivesFailed.has(n.key) ? "Not read" : "—"}</td>
          <td class="is-num" data-label="Links">${s.linksFailed ? "—" : carried.get(n.key)?.links ?? 0}</td>
          <td class=${issue ? "is-note" : "is-blank"}>${issue ? issue.issues.map((i) => i.text).join(" · ") : ""}</td></tr>`;
      })}</tbody></table></div>`;
  }

  let askedWeek = false, failing = false, weekAt = new Map<string, number>();
  function loadWeek() {
    const to = new Date(), from = new Date(to.getTime() - DAYS * DAY);
    void loadFleetArchives(store.get().nodes.filter((n) => n.inRegion && n.admin).map((n) => ({ key: n.key, name: n.name })), (node) => data(client.getMeshTelemetry({ node: node.key, from: from.toISOString(), to: to.toISOString() })))
      .then((results) => {
        if (signal.aborted) return;
        const week = mergeArchives({ archives: store.get().archives, readAt: weekAt }, results, Date.now());
        weekAt = week.readAt;
        store.set({ archives: week.archives, archivesFailed: week.failed, archivesLoading: false });
      });
  }
  async function load() {
    const [nodeLayer, linkLayer] = await Promise.allSettled([data(client.getMapLayer(state.place, "mesh_node")), data(client.getMapLayer(state.place, "mesh_link"))]);
    if (signal.aborted) return;
    // A refresh that fails keeps what was read, with its time.
    failing = nodeLayer.status === "rejected";
    if (nodeLayer.status === "rejected") { if (store.get().state !== "ready") store.set({ state: "failed" }); return; }
    const got = readLayers(nodeLayer.value, linkLayer.status === "fulfilled" ? linkLayer.value : null), at = Date.now(), had = store.get();
    const links = linkLayer.status === "fulfilled" ? { links: got.links, linksFailed: false, linksAt: at } : { linksFailed: !had.linksAt };
    // The nodes beyond are named by the links: links kept from before keep theirs.
    const known = new Set(got.nodes.map((n) => n.key)), nodes = linkLayer.status === "fulfilled" ? got.nodes : [...got.nodes, ...had.nodes.filter((n) => !n.inRegion && !known.has(n.key))];
    store.set({ nodes, sourceStale: nodeLayer.value.metadata.sourceStatus !== "OK", ...links, state: "ready", readAt: at, stale: false, now: at });
    if (!askedWeek) { askedWeek = true; loadWeek(); }
  }
  await load();
  if (signal.aborted) return;
  // The tables are drawn after the page: a link to one of them finds it now.
  if (location.hash === "#beyond") requestAnimationFrame(() => document.getElementById("beyond")?.scrollIntoView({ block: "start" }));
  const timers = [setInterval(() => store.set(layerClock(store.get().readAt, Date.now(), failing)), 10_000), setInterval(() => void load(), REFRESH_MS), setInterval(() => { if (askedWeek) loadWeek(); }, 10 * REFRESH_MS)];
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void load(); }, { signal });
  signal.addEventListener("abort", () => timers.forEach(clearInterval));
}
