/**
 * The mesh over time: which hours each radio was busy, quiet or not being
 * listened to, laid out so a reader sees the pattern and opens any part of it.
 * Pure, so what counts as "not listening" and "usual" is tested.
 *
 * The rule under all of it: an hour a gateway has no record for is an hour
 * nobody was listening there, never an hour of silence. An hour the service
 * has not added up yet is neither, and is left out.
 */
import { regionTimeZone } from "./time.ts";

const HOUR = 3_600_000;
export type HourBucket = { start: string; hoursCounted: number; distinctPackets: number };
export type Receiver = { id: string; name: string; lastHeardHour?: string | null; buckets: HourBucket[] };
export type HourlyDelivery = { stream: { rolledUpThrough: string | null }; receivers: Receiver[] };
/** A radio's hours: a figure, or null; `off` is true where null means nobody was listening. */
export type Rhythm = { values: (number | null)[]; off: boolean[] };

/** What one gateway heard in each hour, in packets a minute. A packet that arrived by several routes counts once. */
export function gatewayRhythm(receiver: Receiver, hours: number[], rolledUpThrough: number): Rhythm {
  const at = new Map(receiver.buckets.filter((b) => b.hoursCounted > 0).map((b) => [Date.parse(b.start), b.distinctPackets / 60]));
  return {
    values: hours.map((h) => at.get(h) ?? null),
    off: hours.map((h) => !at.has(h) && h < rolledUpThrough),
  };
}

/** The same for all gateways together, a packet several of them heard counted once: the picture the packet list is opened from. */
export function streamRhythm(activity: { start: string; hours: number; receivers: number; floodPackets: number }[], hours: number[], rolledUpThrough: number): Rhythm {
  const at = new Map(activity.filter((a) => a.hours > 0 && a.receivers > 0).map((a) => [Date.parse(a.start), a.floodPackets / 60]));
  return { values: hours.map((h) => at.get(h) ?? null), off: hours.map((h) => !at.has(h) && h < rolledUpThrough) };
}
/** True when no hour of a period has a record: what was sent then is not known. */
export const nobodyListened = (from: number, to: number, hours: number[], r: Rhythm) => {
  const inside = hours.map((h, i) => ({ h, i })).filter((x) => x.h >= from && x.h < to);
  return inside.length > 0 && inside.every((x) => r.off[x.i]);
};

/** Join neighbouring hours into spans of `size` (a phone has no room for 168 columns): the mean of what was recorded; off only when every hour was. */
export function joinHours(rhythm: Rhythm, size: number): Rhythm {
  const out: Rhythm = { values: [], off: [] };
  for (let i = 0; i < rhythm.values.length; i += size) {
    const some = rhythm.values.slice(i, i + size).filter((v): v is number => v !== null);
    out.values.push(some.length ? some.reduce((a, b) => a + b, 0) / some.length : null);
    out.off.push(!some.length && rhythm.off.slice(i, i + size).every(Boolean));
  }
  return out;
}

const parts = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "short", month: "short", day: "numeric", hour: "2-digit", hourCycle: "h23" });
const local = (t: number) => {
  const p = Object.fromEntries(parts.formatToParts(t).map((x) => [x.type, x.value]));
  return { day: `${p.weekday}, ${p.month} ${p.day}`, hour: Number(p.hour) % 24 };
};
export type WeekRow = { label: string; hours: (number | undefined)[]; /** Each cell's end. */ ends: (number | undefined)[]; values: (number | null | undefined)[]; off: boolean[] };
/**
 * The same hours as a week: a row a day, newest first, a column an hour of the
 * day in Pacific time. A daily rhythm reads down the columns. `hours` is each
 * cell's start, for its link; a cell outside the period has none.
 */
export function weekGrid(hours: number[], rhythm: Rhythm, size = 1): WeekRow[] {
  const days = new Map<string, Map<number, number[]>>();
  hours.forEach((t, i) => {
    const { day, hour } = local(t), column = Math.floor(hour / size);
    const row = days.get(day) ?? days.set(day, new Map()).get(day)!;
    row.set(column, [...(row.get(column) ?? []), i]);
  });
  const mean = (v: number[]) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
  return [...days].reverse().map(([label, cells]) => {
    const columns = Array.from({ length: 24 / size }, (_, c) => cells.get(c) ?? []);
    return {
      label,
      hours: columns.map((c) => (c.length ? hours[c[0]] : undefined)),
      ends: columns.map((c) => (c.length ? hours[c.at(-1)!] + HOUR : undefined)),
      values: columns.map((c) => !c.length ? undefined : mean(c.map((i) => rhythm.values[i]).filter((v): v is number => v !== null))),
      off: columns.map((c) => c.length > 0 && c.every((i) => rhythm.off[i])),
    };
  });
}

/** The middle recorded hour. */
export function usual(values: (number | null)[]): number | undefined {
  const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : undefined;
}
/** The newest recorded hour against the usual one. Under a day of record there is no "usual". */
export function against(values: (number | null)[]): { latest?: number; usual?: number; text: string } {
  const known = values.filter((x): x is number => x !== null), latest = known.at(-1), mid = usual(values);
  if (latest === undefined) return { text: "" };
  if (known.length < 24 || !mid) return { latest, text: "too little on record to call usual" };
  const share = latest / mid;
  return { latest, usual: mid, text: `${share >= 1.5 ? "busier than" : share <= 0.6 ? "quieter than" : "about"} usual (${mid.toFixed(0)}/min)` };
}

const clock = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const weekday = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "long" });
const dayText = new Intl.DateTimeFormat("en-US", { timeZone: regionTimeZone, weekday: "short", month: "short", day: "numeric" });
/** "Monday 13:00 to 14:00": the period a cell opened. The record is a week long, so a weekday could name two days: the date is under it. */
export const periodTitle = (from: number, to: number) => `${weekday.format(from)} ${clock.format(from)} to ${clock.format(to)}`;
export const periodDay = (from: number) => dayText.format(from);

/** The mesh in a sentence: the Mesh page's title. */
export function meshTitle(active: number, total: number): string {
  if (!total) return "Mesh network";
  return active ? `${active} of ${total} nodes active in the last hour` : `No activity from ${total} nodes in the last hour`;
}

/** The hours of the last `days` that the service has added up, oldest first. The hour in progress is not on record yet, so it is not drawn. */
export function countedHours(rolledUpThrough: number, days = 7): number[] {
  const end = Math.floor((Number.isFinite(rolledUpThrough) ? rolledUpThrough : 0) / HOUR) * HOUR;
  return end ? Array.from({ length: days * 24 }, (_, i) => end - (days * 24 - i) * HOUR) : [];
}
