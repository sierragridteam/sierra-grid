/**
 * One mesh node's neighbours, for its report: the nodes the Grid observed a
 * link with, as map features and as a line of text. Pure, so what is drawn
 * and what is said are tested.
 *
 * The input is `GET /api/v1/mesh/links?node=`. A link is an inference from
 * packet paths the Grid could resolve without guessing: a missing neighbour
 * was not observed, which is not the same as not there. A neighbour that
 * shares no position cannot be drawn; it is counted, never placed.
 */
import { ageText, linkStrength, linkWeight, strengthTone } from "./mesh-fleet.ts";

export type NodeLinks = {
  window: string;
  links: { a: string; b: string; observations: number; bestSnr: number; daysActive: number; lastSeen: string }[];
  nodes?: Record<string, { name: string; nodeType: string; status: string; location: { lat: number; lng: number } | null }>;
};

export type Neighbour = {
  key: string; name: string; type: string;
  observations: number; bestSnr: number; strength: ReturnType<typeof linkStrength>;
  lastSeen: number;
  coordinates?: [number, number];
  /** Straight-line distance from the node, when both share a position. */
  distanceKm?: number;
};

const HOUR = 3_600_000;

export function distanceKm(a: [number, number], b: [number, number]) {
  const rad = Math.PI / 180, dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** The node's neighbours, the most observed link first. `at` is the node's own position, if it shares one. */
export function neighbours(key: string, result: NodeLinks, at?: [number, number]): Neighbour[] {
  const self = key.toLowerCase();
  const out = new Map<string, Neighbour>();
  for (const l of result.links) {
    const a = l.a.toLowerCase(), b = l.b.toLowerCase();
    const other = a === self ? b : b === self ? a : "";
    if (!other || other === self || out.has(other)) continue;
    const ref = result.nodes?.[other] ?? result.nodes?.[a === self ? l.b : l.a];
    const loc = ref?.location;
    const coordinates = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) && (loc.lat !== 0 || loc.lng !== 0) ? [loc.lng, loc.lat] as [number, number] : undefined;
    out.set(other, {
      key: other, name: ref?.name || `Node ${other.slice(0, 8)}`, type: ref?.nodeType ?? "",
      observations: l.observations, bestSnr: l.bestSnr, strength: linkStrength(l.bestSnr), lastSeen: Date.parse(l.lastSeen),
      coordinates, distanceKm: at && coordinates ? distanceKm(at, coordinates) : undefined,
    });
  }
  return [...out.values()].sort((x, y) => y.observations - x.observations || x.name.localeCompare(y.name));
}

/** Neighbours within this distance set the map's first view; farther ones are drawn but start outside it. */
export const NEAR_KM = 50;

/** The placed neighbours the map first fits to: those within NEAR_KM, or all of them when none is that near. */
function nearby(placed: Neighbour[]) {
  const near = placed.filter((n) => n.distanceKm !== undefined && n.distanceKm <= NEAR_KM);
  return new Set((near.length ? near : placed).map((n) => n.key));
}

/**
 * Lines to the neighbours that share a position, and their points. Colour is
 * the link's best signal, width its share of the busiest link's traffic, as
 * on the Mesh page. The map fits the node and its nearby neighbours (`focus`):
 * a hilltop repeater links to nodes a hundred kilometres off, and fitting
 * those would shrink the node's own surroundings to a dot. The far links
 * still leave the view in their direction and are there on zooming out. The
 * node's own pin is the caller's and comes first.
 */
export function neighbourFeatures(at: [number, number], list: Neighbour[], now: number) {
  const placed = list.filter((n) => n.coordinates);
  const busiest = Math.max(1, ...placed.map((n) => n.observations));
  const focus = nearby(placed);
  const lines = placed.map((n) => ({
    type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: [at, n.coordinates!] },
    properties: { kind: "link", key: n.key, label: `Link to ${n.name}`, tone: strengthTone[n.strength], weight: linkWeight(n.observations, busiest), opacity: 0.8, z: 2, flow: now - n.lastSeen <= HOUR },
  }));
  const points = placed.map((n) => ({
    type: "Feature" as const, geometry: { type: "Point" as const, coordinates: n.coordinates! },
    properties: { kind: "neighbour", key: n.key, label: n.name, shortLabel: n.name.replace(/^SIERRA /, ""), tone: "muted", radius: 5, z: 3, focus: focus.has(n.key) },
  }));
  return [...lines, ...points];
}

const windowText = (window: string) => {
  const hours = /^(\d+)h$/.exec(window)?.[1];
  return hours ? `${hours} h` : window;
};

/** The line under the map: how many neighbours, over what window, and how many could not be drawn. */
export function neighbourSummary(list: Neighbour[], window: string, placedSelf: boolean) {
  if (!list.length) return `No neighbors observed in the last ${windowText(window)}. Links are learned only from packet paths the Grid could resolve, so this does not mean it has none.`;
  const placed = placedSelf ? list.filter((n) => n.coordinates).length : 0;
  const count = `${list.length} ${list.length === 1 ? "neighbor" : "neighbors"} observed in the last ${windowText(window)}`;
  const missing = list.length - placed;
  if (!placedSelf) return `${count}. This node shares no position, so they are not drawn.`;
  const drawn = list.filter((n) => n.coordinates), far = drawn.length - nearby(drawn).size;
  const beyond = far ? ` ${far} ${far === 1 ? "is" : "are"} more than ${NEAR_KM} km away: zoom out to see ${far === 1 ? "it" : "them"}.` : "";
  return (missing ? `${count}; ${missing} ${missing === 1 ? "shares" : "share"} no position and ${missing === 1 ? "is" : "are"} not drawn.` : `${count}.`) + beyond;
}

/** One neighbour's link as the map card states it. */
export function neighbourFacts(n: Neighbour, now: number) {
  return [
    { label: "Best SNR", value: `${n.bestSnr.toFixed(1)} dB` },
    { label: "Packets", value: n.observations.toLocaleString("en-US") },
    { label: "Last seen", value: Number.isFinite(n.lastSeen) ? `${ageText(now - n.lastSeen)} ago` : "—" },
    ...(n.distanceKm === undefined ? [] : [{ label: "Distance", value: `${n.distanceKm < 10 ? n.distanceKm.toFixed(1) : Math.round(n.distanceKm)} km` }]),
  ];
}
