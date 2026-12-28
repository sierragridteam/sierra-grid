/**
 * Reading of a National Weather Service bulletin: its "* WHAT...", "* WHEN..."
 * parts, with the hard line wraps taken out, and the few amounts worth a tile.
 * The words stay the forecaster's. A bulletin that is not in that form yields
 * no parts, and an amount that is not plainly stated yields none: the original
 * text is always on the page, so nothing here has to guess.
 */
export type BulletinPart = { label: string; paragraphs: string[]; list?: boolean };
export type Amount = { value: string; sub?: string };
export type Bulletin = { parts: BulletinPart[]; snow?: Amount; gusts?: Amount };

const LABELS: Record<string, string> = { WHAT: "What", WHERE: "Where", WHEN: "When", IMPACTS: "Impacts", "ADDITIONAL DETAILS": "Details" };
const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const label = (heading: string) => LABELS[heading] ?? capital(heading.toLowerCase());

/** Wrapped lines joined into paragraphs; a "- " item starts its own. */
function unwrap(raw: string): string[] {
  const out: string[] = [];
  let open = false;
  for (const line of raw.split("\n").map((l) => l.trim())) {
    if (!line) { open = false; continue; }
    if (!open || line.startsWith("- ")) out.push(line);
    // A word broken at its hyphen ("low-" / "lying") closes up again.
    else out[out.length - 1] += (/[a-z]-$/i.test(out[out.length - 1]) ? "" : " ") + line;
    open = true;
  }
  return out.map((p) => p.replace(/\s+/g, " "));
}

/**
 * One bulletin can speak for two products: "For the Winter Weather Advisory,
 * snow expected. … For the Winter Storm Watch, heavy snow possible. …" Text
 * before the first such phrase belongs to the notice being read.
 */
function byProduct(paragraph: string, own: string): { product: string; text: string }[] {
  const starts = [...paragraph.matchAll(/(?<=^|[.!?] )For the ([A-Z][A-Za-z ]*(?:Watch|Warning|Advisory|Statement)), /g)];
  if (!starts.some((m) => m[1].toLowerCase() === own.toLowerCase())) return [{ product: own, text: paragraph }];
  const out = starts.map((m, i) => ({
    product: m[1].toLowerCase() === own.toLowerCase() ? own : m[1],
    text: capital(paragraph.slice(m.index + m[0].length, starts[i + 1]?.index).trim()),
  }));
  const before = paragraph.slice(0, starts[0].index).trim();
  return before ? [{ product: own, text: before }, ...out] : out;
}

const sentences = (s: string) => s.split(/(?<=[.!?]) /);
const AMOUNT = /(up to |around |near |over |between )?(?:(\d+(?:\.\d+)?)(?: ?(feet|foot|ft|inches|inch|in|"))? (?:to|and) )?(\d+(?:\.\d+)?|a) ?(feet|foot|ft|inches|inch|in|")(?![a-z])(?! per| an hour)/gi;
const HEIGHT = /\b(above|below|between) (\d{4,5}) ?(?:feet|ft|')?(?: (?:to|and) (\d{4,5}))?/i;
const feet = (n: string) => `${Number(n).toLocaleString("en-US")}`;

/** The main accumulation as stated, where it applies, and any larger amount the bulletin gives. */
function snowAmount(what: string): Amount | undefined {
  type Found = { text: string; inches: number; rest: string };
  const found: Found[] = [];
  let additional = false;
  for (const sentence of sentences(what)) {
    if (/\b(ice|sleet|hail|rain|rainfall)\b/i.test(sentence)) continue;
    // Once it has started, a later sentence can carry the larger amount without the word ("10 to 20 inches above 5000 feet").
    // The tile starts at the statement about snow, not at a lesser "minor accumulations".
    if (!found.length && (!/\bsnow accumulations?\b/i.test(sentence) || /\bminor (snow )?accumulations?\b/i.test(sentence))) continue;
    if (!found.length) additional = /\badditional snow\b/i.test(sentence);
    // No snow depth is over 50 feet: a larger number is an elevation.
    const matches = [...sentence.matchAll(AMOUNT)].filter((m) => m[4].toLowerCase() === "a" || Number(m[4]) <= 50 || /^(in|")/i.test(m[5]));
    matches.forEach((m, i) => {
      const unit = (u: string) => (/^f/i.test(u) ? "ft" : "in");
      const top = m[4].toLowerCase() === "a" ? 1 : Number(m[4]), low = m[2];
      const range = low ? `${low}${m[3] && unit(m[3]) !== unit(m[5]) ? ` ${unit(m[3])}` : ""} to ${top}` : `${top}`;
      found.push({ text: `${(m[1] ?? "").toLowerCase().replace("between ", "")}${range} ${unit(m[5])}`, inches: top * (unit(m[5]) === "ft" ? 12 : 1), rest: sentence.slice(m.index + m[0].length, matches[i + 1]?.index) });
    });
  }
  const main = found[0];
  if (!main) return undefined;
  const h = HEIGHT.exec(main.rest);
  const where = h ? `${h[1].toLowerCase()} ${feet(h[2])}${h[3] ? `${/between/i.test(h[1]) ? " and" : " to"} ${feet(h[3])}` : ""} ft` : "";
  const most = found.reduce((a, b) => (b.inches > a.inches ? b : a));
  const place = [additional ? "additional" : "", /\bpossible\b/i.test(main.rest) ? "possible" : "", where].filter(Boolean).join(" ");
  return { value: capital(main.text), sub: [place, most !== main ? `locally ${most.text}` : ""].filter(Boolean).join("; ") || undefined };
}

/** The strongest gust stated. */
function gustAmount(what: string): Amount | undefined {
  let best: { mph: number; possible: boolean } | undefined;
  for (const sentence of sentences(what)) {
    const at = sentence.search(/\bgust/i);
    if (at < 0) continue;
    for (const m of sentence.slice(at).matchAll(/(\d+) ?mph/gi))
      if (!best || Number(m[1]) > best.mph) best = { mph: Number(m[1]), possible: /\b(possible|could|may)\b/i.test(sentence) };
  }
  return best && { value: `Up to ${best.mph} mph`, sub: best.possible ? "possible" : undefined };
}

/** `product` is the notice being read ("Winter Storm Watch"); the bulletin may cover others too. */
export function readBulletin(description: string, product: string, instruction = ""): Bulletin {
  const heads = [...(description || "").matchAll(/^\* ?([A-Z][A-Z /]*[A-Z])\.\.\./gm)];
  const parts: BulletinPart[] = [];
  const others = new Map<string, string[]>();
  let what = "";
  const add = (name: string, paragraphs: string[]) => {
    if (!paragraphs.length) return;
    const list = paragraphs.every((p) => p.startsWith("- "));
    parts.push({ label: name, paragraphs: list ? paragraphs.map((p) => p.slice(2)) : paragraphs, ...(list ? { list } : {}) });
  };
  if (heads.length) {
    add("Notice", unwrap(description.slice(0, heads[0].index)));
    heads.forEach((m, i) => {
      const own: string[] = [];
      for (const paragraph of unwrap(description.slice(m.index + m[0].length, heads[i + 1]?.index)))
        for (const piece of byProduct(paragraph, product)) {
          if (piece.product === product) own.push(piece.text);
          else others.set(piece.product, [...(others.get(piece.product) ?? []), piece.text]);
        }
      if (m[1] === "WHAT") what = own.join(" ");
      add(label(m[1]), own);
    });
    for (const [name, paragraphs] of others) add(`Also: ${name}`, paragraphs);
  }
  add("What to do", unwrap(instruction));
  return { parts, snow: snowAmount(what), gusts: gustAmount(what) };
}
