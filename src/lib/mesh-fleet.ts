/**
 * The mesh as a fleet: what the overview map and dashboard show. Pure, so the
 * thresholds and rankings are tested rather than eyeballed.
 *
 * Inputs are the place's mesh_node and mesh_link layers and each monitored
 * node's telemetry archive. Nothing here invents a reading: a node without a
 * monitor is judged only on mesh activity, and missing data stays missing.
 */
import type { V1MeshTelemetryArchive } from "@sierragridteam/sdk";
import { telemetrySeries, type TelemetryMetric } from "./mesh-telemetry.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type MeshNode = {
  key: string; name: string; type: string; inRegion: boolean;
  coordinates?: [number, number];
  lastHeardAt?: number; lastRelayedAt?: number;
  reachability?: string;
  admin?: { lastSuccessAt?: number; batteryVolts?: number | null; reporterId?: string } | null;
};
export type MeshLink = { a: string; b: string; observations: number; bestSnr: number; lastSeen: number; coordinates: [number, number][] };

/**
 * Latest of the two activity clocks, ignoring future stamps (node clocks drift; ours do not).
 * Activity is what the Grid observed on the mesh: the node's advert or a packet it relayed.
 * A monitor's read is a second, separate observation and is never counted here: a repeater can
 * relay while the gateway that reads it has no power or internet, and a node can answer a login
 * while nothing it sends reaches the Grid. The data service's MCP mesh tools draw the same line.
 */
export const lastActive = (n: MeshNode, now: number) => {
  const t = [n.lastHeardAt, n.lastRelayedAt].filter((v): v is number => Number.isFinite(v) && v! <= now);
  return t.length ? Math.max(...t) : undefined;
};

/**
 * When a monitor last read the node, if that read is recent enough to say the node is answering
 * now: within an hour on the relay's schedule, eight for an operator's own monitor (the marks
 * mesh-monitors.ts uses). Undefined when no monitor reads it, it is marked unreachable, or the
 * read is older than that.
 */
export function monitorReadAt(n: MeshNode, now: number) {
  const read = n.admin?.lastSuccessAt;
  if (read === undefined || !Number.isFinite(read) || read > now || n.reachability === "UNREACHABLE") return undefined;
  return now - read <= (n.admin?.reporterId === "relay" ? HOUR : 8 * HOUR) ? read : undefined;
}

/** Link strength from the best SNR heard on it (MeshCore decodes down to about −7.5 dB at SF8). */
export function linkStrength(snr: number): "strong" | "fair" | "weak" {
  return snr >= 8 ? "strong" : snr >= 3 ? "fair" : "weak";
}
export const strengthTone = { strong: "pine", fair: "ochre", weak: "manzanita" } as const;

/**
 * How a link is drawn: weight and opacity by how many packets it was seen to
 * carry, green when it carried one in the last day (as a node is green when it
 * is active) and grey when it did not. Its `bestSnr` draws nothing: that is the
 * receiving gateway's reading of a packet's last hop, given to every link the
 * packet crossed, so it says nothing of the link. A square root keeps the few
 * busy links apart from the many a packet crossed once.
 */
export function linkLook(l: { observations: number; lastSeen: number }, busiest: number, now: number) {
  const share = Math.sqrt(Math.min(1, Math.max(0, l.observations) / Math.max(1, busiest))), today = linkedToday(l.lastSeen, now);
  const round = (v: number) => Math.round(v * 100) / 100;
  return { tone: today ? "pine" : "muted", weight: round(0.75 + 2 * share), opacity: round(today ? 0.35 + 0.5 * share : 0.3 + 0.2 * share) };
}
export const linkedToday = (lastSeen: number, now: number) => now - lastSeen <= DAY;

/**
 * The time a page of layers may speak of: now while they are being read, and
 * the time of the last read once refreshes have failed for a while. Without it
 * every node would drift into "silent" because the reads stopped.
 */
export const LAYERS_STALE_MS = 3 * 60_000;
export function layerClock(readAt: number, now: number, failing: boolean): { now: number; stale: boolean } {
  const old = readAt > 0 && now - readAt > LAYERS_STALE_MS;
  // A tab that slept is old without a read having failed: time waits for the read, and nothing is said.
  return { now: old ? readAt : now, stale: old && failing };
}

export type Severity = "alarm" | "warn";
export type Issue = { severity: Severity; text: string };
export type Attention = { node: MeshNode; issues: Issue[]; worst: Severity };

/**
 * What needs investigating, worst first. Activity applies to every node;
 * monitor rules only where a monitor has reached the node at least once.
 */
export function attention(nodes: MeshNode[], archives: Map<string, V1MeshTelemetryArchive>, now: number): Attention[] {
  const out: Attention[] = [];
  const errorShares: number[] = [];
  const shareOf = (key: string) => {
    const archive = archives.get(key);
    if (!archive) return undefined;
    const errors = mean(telemetrySeries(archive, "receiveErrorsPerMinute").points, now - DAY);
    const received = mean(telemetrySeries(archive, "packetsReceivedPerMinute").points, now - DAY);
    return errors !== undefined && received ? errors / (errors + received) : undefined;
  };
  for (const n of nodes) { const s = shareOf(n.key); if (s !== undefined) errorShares.push(s); }
  const typicalShare = median(errorShares);

  for (const n of nodes.filter((node) => node.inRegion)) {
    const issues: Issue[] = [];
    const active = lastActive(n, now);
    // Each of the two observations qualifies the other and neither replaces it. A node a monitor
    // is reading is on, so its silence on the mesh is said but does not alarm; a node still
    // heard or relaying is working, so a monitor that cannot reach it does not alarm either.
    const read = monitorReadAt(n, now);
    const readNote = read === undefined ? "" : ` · a monitor read it ${ageText(now - read)} ago`;
    if (active === undefined) issues.push({ severity: "warn", text: `No activity on record${readNote}` });
    else if (now - active > 2 * DAY) issues.push({ severity: read === undefined ? "alarm" : "warn", text: `Silent on the mesh for ${ageText(now - active)}${readNote}` });
    else if (now - active > 12 * HOUR) issues.push({ severity: "warn", text: `Quiet on the mesh for ${ageText(now - active)}${readNote}` });

    if (n.admin) {
      const reached = n.admin.lastSuccessAt;
      if (n.reachability === "UNREACHABLE" && reached !== undefined) {
        const working = active !== undefined && now - active <= 12 * HOUR;
        issues.push({
          severity: !working && now - reached > 7 * DAY ? "alarm" : "warn",
          text: `Monitor can't reach it (last ${ageText(now - reached)} ago)${working ? ` · active on the mesh ${ageText(now - active)} ago` : ""}`,
        });
      }
      const archive = archives.get(n.key);
      if (archive) {
        const battery = telemetrySeries(archive, "batteryVolts");
        const known = battery.points.filter((p) => p.value !== null), recent = known.filter((p) => p.time >= now - DAY);
        // The last reading stands with its age: a battery that was low when the readings stopped is the likeliest reason they stopped.
        const last = known.at(-1), latest = last?.value;
        if (last && latest !== undefined && latest !== null) {
          const when = now - last.time > DAY ? `, read ${ageText(now - last.time)} ago` : "";
          if (latest < 3.5) issues.push({ severity: "alarm", text: `Battery low · ${latest.toFixed(2)} V${when}` });
          else if (latest < 3.7) issues.push({ severity: "warn", text: `Battery low · ${latest.toFixed(2)} V${when}` });
          const first = recent[0]?.value;
          if (first !== null && first !== undefined && first - latest > 0.15) issues.push({ severity: "warn", text: `Battery falling · −${(first - latest).toFixed(2)} V in 24 h` });
        }
        const resets = archive.reboots.map((t) => Date.parse(t)).filter((t) => t >= now - DAY).length;
        if (resets) issues.push({ severity: resets > 2 ? "alarm" : "warn", text: resets === 1 ? "Rebooted in the last 24 h" : `Rebooted ${resets}× in 24 h` });
        const share = shareOf(n.key);
        if (share !== undefined && typicalShare !== undefined && share > 0.5 && share > typicalShare * 1.25)
          issues.push({ severity: "warn", text: `Receive errors ${Math.round(share * 100)}% of traffic (mesh typical ${Math.round(typicalShare * 100)}%)` });
        const temp = telemetrySeries(archive, "temperatureC").latest;
        if (temp !== undefined && temp >= 50) issues.push({ severity: temp >= 60 ? "alarm" : "warn", text: `Running hot · ${temp.toFixed(0)} °C` });
      }
    }
    if (issues.length) out.push({ node: n, issues, worst: issues.some((i) => i.severity === "alarm") ? "alarm" : "warn" });
  }
  const rank = (a: Attention) => (a.worst === "alarm" ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || b.issues.length - a.issues.length || a.node.name.localeCompare(b.node.name));
}

/** Map tone for a node: its worst issue, else live (relayed or heard in the last hour), else quiet. */
export function nodeTone(n: MeshNode, issues: Attention | undefined, now: number) {
  if (issues?.worst === "alarm") return "alarm";
  if (issues?.worst === "warn") return "ochre";
  const active = lastActive(n, now);
  return active !== undefined && now - active <= HOUR ? "pine" : "muted";
}

/** Hourly buckets across `days`, ending at the current hour. */
export function hourBuckets(now: number, days: number) {
  const end = Math.ceil(now / HOUR) * HOUR, start = end - days * DAY;
  return Array.from({ length: days * 24 }, (_, i) => start + i * HOUR);
}

/** One heatmap row per node: the metric's mean in each hourly bucket, null where nothing was reported. */
export function heatmapRows(nodes: MeshNode[], archives: Map<string, V1MeshTelemetryArchive>, metric: TelemetryMetric, buckets: number[]) {
  return nodes.flatMap((n) => {
    const archive = archives.get(n.key);
    if (!archive) return [];
    const points = telemetrySeries(archive, metric).points;
    return [{ node: n, values: buckets.map((start) => mean(points, start, start + HOUR) ?? null) }];
  });
}

/**
 * Receive errors as a percentage of everything the node took in, per hourly
 * bucket (null where either rate is missing or nothing arrived). Raw error
 * counts follow traffic; the share shows a node whose radio is struggling.
 */
export function errorRateRows(nodes: MeshNode[], archives: Map<string, V1MeshTelemetryArchive>, buckets: number[]) {
  const errors = heatmapRows(nodes, archives, "receiveErrorsPerMinute", buckets);
  const received = heatmapRows(nodes, archives, "packetsReceivedPerMinute", buckets);
  return errors.map((row, r) => ({
    node: row.node,
    values: row.values.map((e, i) => {
      const ok = received[r].values[i];
      return e === null || ok === null || e + ok <= 0 ? null : (100 * e) / (e + ok);
    }),
  }));
}

function mean(points: { time: number; value: number | null }[], from: number, to = Infinity) {
  const values = points.filter((p) => p.value !== null && p.time >= from && p.time < to).map((p) => p.value as number);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
}
function median(values: number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
export function ageText(ms: number) {
  const hours = ms / HOUR;
  return hours < 1 ? `${Math.max(1, Math.round(ms / 60_000))} min` : hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
}

const stamp = (v?: string | null) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : undefined; };
/** The two map layers as plain nodes and links. */
export function readLayers(nodeLayer: any, linkLayer: any): { nodes: MeshNode[]; links: MeshLink[] } {
  const nodes: MeshNode[] = nodeLayer.features.filter((f: any) => f.properties.mesh).map((f: any) => {
    const m = f.properties.mesh, admin = m.admin?.lastSuccessAt ? m.admin : undefined;
    return {
      key: m.publicKey, name: m.name || f.properties.headline, type: m.nodeType || "", inRegion: m.inRegion !== false,
      coordinates: f.geometry?.type === "Point" ? f.geometry.coordinates : undefined,
      lastHeardAt: stamp(m.lastHeardAt), lastRelayedAt: stamp(m.lastRelayedAt), reachability: m.reachability,
      admin: admin ? { lastSuccessAt: stamp(admin.lastSuccessAt), batteryVolts: admin.batteryVolts, reporterId: admin.reporterId } : undefined,
    };
  });
  // The link layer carries the remote nodes it reaches (inRegion: false) as well as links.
  for (const f of linkLayer?.features ?? []) {
    const m = f.properties.mesh;
    if (m && !nodes.some((n) => n.key === m.publicKey))
      nodes.push({ key: m.publicKey, name: m.name || f.properties.headline, type: m.nodeType || "", inRegion: m.inRegion !== false, coordinates: f.geometry?.type === "Point" ? f.geometry.coordinates : undefined, lastHeardAt: stamp(m.lastHeardAt), lastRelayedAt: stamp(m.lastRelayedAt) });
  }
  const links: MeshLink[] = (linkLayer?.features ?? []).filter((f: any) => f.properties.meshLink && f.geometry?.type === "LineString").map((f: any) => {
    const l = f.properties.meshLink;
    return { a: l.a, b: l.b, observations: l.observations, bestSnr: l.bestSnr, lastSeen: Date.parse(l.lastSeen), coordinates: f.geometry.coordinates };
  });
  return { nodes, links };
}
