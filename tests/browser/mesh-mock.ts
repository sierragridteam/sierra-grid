import type { Page, Route } from "@playwright/test";

/**
 * Invented mesh data for the messages and gateway-reach pages, and the routes
 * that serve it. Nothing here was heard on any radio: every name, key, text
 * and position is made up, so the tests do not depend on what the live mesh
 * said today and the repository holds nobody's words.
 */
const key = (byte: string) => byte.repeat(32);
const ref = (byte: string, name: string) => ({ id: `meshcore:${key(byte)}`, name, placeIds: [] as string[] });
export const ridge = ref("0a", "TEST Ridge Gtwy"), harbor = ref("0b", "TEST Harbor Gtwy"), summit = ref("0c", "TEST Summit Gtwy");
export const alder = ref("a1", "TEST Alder Rptr"), birch = ref("b2", "TEST Birch Rptr"), cedar = ref("c3", "TEST Cedar Rptr"), dogwood = ref("d4", "TEST Dogwood Rptr"), elm = ref("e5", "TEST Elm Rptr");
/** A node whose adverts were recorded and whose report the events list no longer serves. */
export const expired = ref("ee", "TEST Expired Node");
export const keyOf = (node: { id: string }) => node.id.replace("meshcore:", "");

const HOUR = 3_600_000;
const hour = (back = 0) => new Date(Math.floor(Date.now() / HOUR) * HOUR - back * HOUR).toISOString();
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const scope = { kind: "ALL", radiusKm: null };
const keptSince = () => hour(7 * 24);

export const HOSTILE_TEXT = `<img src=x onerror="window.__grid_xss=1"> see https://example.test/not-a-link`;
type Receiver = { radio: typeof ridge; hops: number | null; late?: boolean };
export const message = (n: number, minutes: number, over: Record<string, unknown> = {}, receivers: Receiver[] = [{ radio: ridge, hops: 4 }]) => ({
  channel: "Public", text: `Invented test message ${n}`, senderName: `Tester ${n}`, sentAt: ago(minutes), firstHeardAt: ago(minutes), hash: n.toString(16).padStart(16, "0"),
  firstHops: receivers[0]?.hops ?? null, maxHops: Math.max(0, ...receivers.map((r) => r.hops ?? 0)) + 1, corroboratedBy: 1, copiesCapped: false,
  receivers: receivers.map((r) => ({ radio: r.radio, heardAt: ago(minutes), hops: r.hops, late: !!r.late })), ...over,
});
export const CHANNELS = ["#fire", "#motherlode", "#sierrahwy4", "#sierras", "Public"];
export const MESSAGES = [
  message(1, 6, { text: "Radio check from the ridge, anyone copy?" }),
  message(2, 9, { text: "Copy, loud and clear in the valley.", corroboratedBy: 2 }, [{ radio: ridge, hops: 2 }, { radio: harbor, hops: 11, late: true }]),
  message(3, 14, { text: HOSTILE_TEXT, senderName: "<b>Tester</b> 3" }),
  message(4, 31, { text: "Snow starting at the pass, chains likely tonight.", channel: "#sierrahwy4" }, [{ radio: ridge, hops: 0 }]),
  message(5, 47, { text: "Testing a new repeater, please ignore.", senderName: "" }),
  message(6, 75, { text: "Road is clear past the bridge.", channel: "#sierrahwy4", sentAt: "1970-01-01T00:07:00Z" }),
  message(7, 26 * 60, { text: "Good evening mesh.", corroboratedBy: 0 }),
  message(8, 27 * 60, { text: "Evening. Antenna is back up after the wind." }),
];
export const messagesAnswer = (messages = MESSAGES, over: Record<string, unknown> = {}) => ({ channels: CHANNELS, from: keptSince(), to: new Date().toISOString(), keptSince: keptSince(), messages, nextBefore: "", truncated: false, scanLimited: false, scope, ...over });

const bucket = () => ({ start: hour(24), hours: 23, hoursCounted: 23, packets: 900, distinctPackets: 800, floodPackets: 700, lost: 0, otherPackets: 0, sharedPackets: 0, otherReceivers: 0, shareHeard: null, hoursCompared: 0 });
/** Which gateways are reporting. `quiet` ones reported two days back and not since. */
export const deliveryAnswer = ({ reporting = [ridge, harbor], quiet = [] as (typeof ridge)[], lastReceivedAt = ago(1) as string | null } = {}) => ({
  from: hour(24), to: hour(1), bucket: "WINDOW", minListeningSeconds: 1800, minComparedPackets: 20, minReachChecks: 3, truncated: false, scope, places: [], activity: [], reach: [],
  stream: { lastReceivedAt, rolledUpThrough: lastReceivedAt === null ? null : hour(1) },
  receivers: [...reporting.map((r) => ({ ...r, buckets: [bucket()], lastHeardHour: hour(2) })), ...quiet.map((r) => ({ ...r, buckets: [], lastHeardHour: hour(50) }))],
});

const heard = (prefix: string, node: typeof ridge | null, packets: number, over: Record<string, unknown> = {}) => ({ prefix, candidates: node ? 1 : 3, fromSender: false, node, packets, copies: packets + 5, snrMedian: 9.5, rssiMedian: -82, lastHeardAt: ago(70), ...over });
const radioRows = (radio: typeof ridge, rows: ReturnType<typeof heard>[]) => ({ radio, packets: rows.reduce((n, r) => n + r.packets, 0), copies: rows.reduce((n, r) => n + r.copies, 0), rows: rows.length, truncated: false, heardFrom: rows });
const window = () => ({ from: hour(24), to: hour(0), keptSince: keptSince(), windowShortened: false });
export const heardFromAnswer = (over: Record<string, unknown> = {}) => ({ ...window(), scope, radios: [
  radioRows(ridge, [
    heard("a1a1", alder, 640, { snrMedian: 11.75, rssiMedian: -41 }), heard("a1a1a1", alder, 60, { snrMedian: 10, rssiMedian: -44 }),
    heard("b2b2", birch, 210, { snrMedian: 5.25, rssiMedian: -97 }), heard("d4d4", dogwood, 48, { snrMedian: -1.5, rssiMedian: -112 }),
    heard("c3c3", cedar, 30, { snrMedian: 8, rssiMedian: -90 }),
    heard("e1", null, 180, { candidates: 4 }), heard("7f", null, 22, { candidates: 1 }), heard("9d", null, 9, { candidates: 0 }),
    heard("", null, 35, { candidates: 0, fromSender: true }),
  ]),
  radioRows(harbor, [heard("e5e5", elm, 90, { snrMedian: 11.5, rssiMedian: -95 }), heard("c0", null, 14, { candidates: 2 })]),
], ...over });
const heardBy = (radio: typeof ridge, hopsMin: number | null, hopsMedian: number | null, hopsMax: number | null, adverts: number) => ({ radio, adverts, copies: adverts * 2, hopsMin, hopsMedian, hopsMax, firstHeardAt: ago(20 * 60), lastHeardAt: ago(80) });
export const reachOfAnswer = (node: typeof ridge, over: Record<string, unknown> = {}) => ({ ...window(), node, adverts: 24, advertsCapped: false, radiosAsked: 2,
  radios: node.id === expired.id ? [] : node.id === dogwood.id ? [heardBy(ridge, 1, 2, 4, 6), heardBy(harbor, 7, 9, 12, 3)] : [heardBy(ridge, 0, 0, 0, 20)], ...over });

/** Invented positions in the foothills. The Harbor gateway and Cedar share none; the expired node has no report at all. */
const POSITIONS: Record<string, [number, number]> = { [ridge.id]: [38.22, -120.42], [alder.id]: [38.3, -120.3], [birch.id]: [38.14, -120.36], [dogwood.id]: [38.36, -120.16], [elm.id]: [38.07, -120.53] };
// ---- Packets heard: three invented packets and how each reached the gateways ----
type Hop = { prefix: string; candidates: number; node: typeof ridge | null };
const namedHop = (node: typeof ridge, bytes = 2): Hop => ({ prefix: keyOf(node).slice(0, bytes * 2), candidates: 1, node });
const prefixHop = (prefix: string, candidates: number): Hop => ({ prefix, candidates, node: null });
const copyOf = (radio: typeof ridge, path: Hop[] | null, minutes: number, over: Record<string, unknown> = {}) => ({ radio, heardAt: ago(minutes), hops: path ? path.length : null, path: path ?? [], snr: 9.5, rssi: -82, late: false, timesHeard: 1, ...over });
const linksOf = (copies: ReturnType<typeof copyOf>[]) => copies.flatMap((c) => c.path.map((hop, i) => ({ from: hop, to: i + 1 < c.path.length ? c.path[i + 1] : { prefix: keyOf(c.radio).slice(0, 4), candidates: 1, node: c.radio }, copies: 1, samePrefix: false, toReceiver: i + 1 === c.path.length })));
const packetOf = (hash: string, kind: string, minutes: number, copies: ReturnType<typeof copyOf>[], over: Record<string, unknown> = {}) => {
  const hops = copies.map((c) => c.hops).filter((h): h is number => h !== null);
  return { hash, firstHeardAt: ago(minutes), kind, route: hops.length ? "FLOOD" : "DIRECT", receivers: copies.length, maxHops: hops.length ? Math.max(...hops) : null, firstHops: copies[0]?.hops ?? null, copiesCapped: false, check: null, sender: null, message: null, ...over };
};
const said = { channel: "Public", text: "Radio check from the ridge, anyone copy?", senderName: "Tester 1", sentAt: ago(6), corroboratedBy: 1 };
/** A message one gateway heard while the other was not listening; an announcement two heard and one, listening, did not; data that was not repeated. */
export const packetDetails = () => {
  const message = [copyOf(ridge, [namedHop(alder), prefixHop("e1", 4), namedHop(birch), prefixHop("9d", 0)], 6, { snr: 11.75, rssi: -41 })];
  const advert = [copyOf(ridge, [namedHop(cedar), prefixHop("e1", 2)], 12), copyOf(harbor, [namedHop(cedar), prefixHop("7f", 1), namedHop(elm), prefixHop("e1", 2), namedHop(alder)], 11, { late: true, timesHeard: 3, snr: -1.5, rssi: -112 })];
  const data = [copyOf(ridge, null, 20)];
  return [
    { packet: packetOf("00000000000000a1", "CHANNEL_TEXT", 6, message, { message: said }), copies: message, notHeard: [], unknown: [harbor], links: linksOf(message) },
    { packet: packetOf("00000000000000a2", "ADVERT", 12, advert, { sender: dogwood }), copies: advert, notHeard: [summit], unknown: [], links: linksOf(advert) },
    { packet: packetOf("00000000000000a3", "CHANNEL_DATA", 20, data), copies: data, notHeard: [], unknown: [], links: [] },
  ];
};
export const packetsAnswer = () => ({ from: keptSince(), to: new Date().toISOString(), keptSince: keptSince(), packets: packetDetails().map((d) => d.packet), nextBefore: "", truncated: false, scanLimited: false, scope });

/** The gateways are the relay's companions: the Mesh page lists them from their monitor readings. */
const GATEWAYS = [ridge.id, harbor.id];
const admin = () => ({
  airtimeMs: "0", batteryPercent: 81, batteryPercentSource: "", batteryVolts: 4.02, directDups: "0", floodDups: "0", fullEvents: "0", humidity: null, lastAttemptAt: ago(3), lastRssiDbm: null, lastSnrDb: null,
  lastSuccessAt: ago(3), noiseFloorDbm: -110, packetsReceived: "2200", packetsSent: "3100", pressure: null, recvDirect: "0", recvErrors: "0", recvFlood: "0", reportedAt: ago(3), reporterId: "relay",
  rxAirtimeMs: "0", sentDirect: "0", sentFlood: "0", temperatureC: 16.4, txQueueLen: null, uptimeSeconds: "126000", via: "", how: "", readAt: ago(3),
});
export const nodeEvent = (node: typeof ridge) => {
  const at = POSITIONS[node.id];
  return {
    id: node.id, layer: "MESH", category: "mesh node", severity: "INFO", status: "ACTIVE", headline: node.name, summary: "", subhead: "", description: "", areaLabel: "", canonicalUrl: "",
    geometry: at ? { geojson: "", object: { type: "Point", coordinates: [at[1], at[0]] }, bbox: { minLat: at[0], minLng: at[1], maxLat: at[0], maxLng: at[1] }, centroid: { lat: at[0], lng: at[1] } } : null, placeIds: [],
    provenance: { sourceId: "meshcore", sourceName: "MeshCore", attribution: "", sourceUrl: "", fetchedAt: ago(2) }, effective: null, expires: null, observedAt: ago(2), ingestedAt: ago(2), revision: 1, readings: 0, enhancement: null,
    mesh: { publicKey: keyOf(node), nodeType: GATEWAYS.includes(node.id) ? "companion" : "repeater", name: node.name, telemetry: { snr: 0, rssi: 0, hopCount: 0, gateways: [], lastAdvertAt: ago(90), admin: GATEWAYS.includes(node.id) ? admin() : null, lastHeardAt: ago(90), lastRelayedAt: ago(5), readVia: [] }, reachability: "UNKNOWN" }, nature: "STATE",
  };
};
export const eventsAnswer = () => ({ events: [ridge, harbor, alder, birch, cedar, dogwood, elm].map(nodeEvent), nextPageToken: "", totalMatches: null, counts: [], matches: {}, search: null });

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "Etag, Retry-After" };
export const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: "application/json", headers: { ...CORS, ...headers }, body: JSON.stringify(body) });
/** The service refusing while busy, as it does: 503 with the seconds to wait. */
export const busy = (route: Route, retryAfter: string | null = "1") =>
  json(route, { code: 14, codeName: "UNAVAILABLE", message: "busy", details: [] }, 503, retryAfter === null ? {} : { "retry-after": retryAfter });
export const broken = (route: Route) => json(route, { code: 13, codeName: "INTERNAL", message: "broken", details: [] }, 500);
const at = (path: string) => (url: URL) => url.pathname === path;

export type Mocks = {
  messages?: (route: Route, url: URL) => unknown; delivery?: (route: Route) => unknown; heardFrom?: (route: Route) => unknown;
  reachOf?: (route: Route, url: URL) => unknown; events?: (route: Route) => unknown;
};
/**
 * Serve every mesh read of the two pages from the invented data. A test
 * passes its own handler for the read it is about. Messages honour `channel`
 * (an unpublished one is the service's 400).
 */
export async function mockMesh(page: Page, mocks: Mocks = {}) {
  await page.route(at("/api/v1/mesh/messages"), (route) => {
    const url = new URL(route.request().url());
    if (mocks.messages) return mocks.messages(route, url);
    const channel = url.searchParams.get("channel");
    if (channel && !CHANNELS.includes(channel)) return json(route, { code: 3, codeName: "INVALID_ARGUMENT", message: "unknown channel", details: [] }, 400);
    return json(route, messagesAnswer(channel ? MESSAGES.filter((m) => m.channel === channel) : MESSAGES));
  });
  await page.route(at("/api/v1/mesh/delivery"), (route) => (mocks.delivery ? mocks.delivery(route) : json(route, deliveryAnswer())));
  await page.route(at("/api/v1/mesh/heard-from"), (route) => (mocks.heardFrom ? mocks.heardFrom(route) : json(route, heardFromAnswer())));
  await page.route(at("/api/v1/mesh/reach-of"), (route) => {
    const url = new URL(route.request().url());
    if (mocks.reachOf) return mocks.reachOf(route, url);
    const wanted = (url.searchParams.get("node") ?? "").replace("meshcore:", "");
    const node = [alder, birch, cedar, dogwood, elm, expired].find((n) => keyOf(n) === wanted);
    return node ? json(route, reachOfAnswer(node)) : json(route, { code: 5, codeName: "NOT_FOUND", message: "no such node", details: [] }, 404);
  });
  await page.route(at("/api/v1/mesh/packets"), (route) => json(route, packetsAnswer()));
  await page.route((url) => /^\/api\/v1\/mesh\/packets\/[0-9a-f]{16}$/.test(url.pathname), (route) => {
    const found = packetDetails().find((d) => new URL(route.request().url()).pathname.endsWith(d.packet.hash));
    return found ? json(route, found) : json(route, { code: 5, codeName: "NOT_FOUND", message: "no such packet", details: [] }, 404);
  });
  // A node's own report (Events): the node, with no history, relations or links to speak of.
  const NODES = [ridge, harbor, alder, birch, cedar, dogwood, elm];
  await page.route((url) => /^\/api\/v1\/events\/meshcore(:|%3A)[0-9a-f]{64}(\/|$)/i.test(url.pathname), (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname), node = NODES.find((n) => path.includes(n.id));
    if (!node) return json(route, { code: 5, codeName: "NOT_FOUND", message: "no such report", details: [] }, 404);
    if (path.endsWith("/history")) return json(route, { collapsed: [], nextPageToken: "", revisions: [], search: null, totalMatches: null });
    if (path.endsWith("/related")) return json(route, { eventId: node.id, related: [] });
    return json(route, nodeEvent(node));
  });
  await page.route(at("/api/v1/mesh/links"), (route) => json(route, { generatedAt: ago(0), links: [], nodes: {}, window: "72h" }));
  await page.route((url) => url.pathname === "/api/v1/events" && url.searchParams.get("layer") === "MESH", (route) => (mocks.events ? mocks.events(route) : json(route, eventsAnswer())));
}
export const ready = (page: Page) => page.locator("#content[aria-busy='false']").waitFor({ timeout: 30000 });
