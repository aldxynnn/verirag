import type { DocumentItem } from "./types";
import type { Passage } from "./api";

export type Reference = {
  doc: string;
  page: number;
  passage: string;
  quote: string;
  title: string;
  key: string;
  hint?: string;
};
export type Turn = {
  question: string;
  answer: string;
  refs: Reference[];
  note?: string;
  comparison?: boolean;
  summary?: boolean;
};
export type Chat = { id: string; folder: string; sources: string[]; turns: Turn[] };
export type Folder = { id: string; name: string; docs: string[] };

const words = (text: string) =>
  text
    .toLowerCase()
    .match(/[\p{L}\d_-]{4,}/gu)
    ?.filter(
      (w) =>
        ![
          "dari",
          "pada",
          "yang",
          "untuk",
          "with",
          "from",
          "this",
          "that",
          "must",
          "akan",
          "dalam",
        ].includes(w),
    ) ?? [];

// Extract representative sentences, preserving exact text and provenance even offline.
export function highlights(doc: DocumentItem, passages: Passage[], count: number, focus = "") {
  const freq = new Map<string, number>();
  const terms = words(focus);
  const seen = new Set<string>();
  const lines = passages.flatMap((p) =>
    p.text.split(/(?<=[.!?])\s+|\n+/).flatMap((line) => {
      const quote = line.replace(/^[-*#•\s]+/, "").trim();
      if (
        quote.length < 22 ||
        seen.has(quote) ||
        quote.startsWith(doc.title) ||
        /simulasi untuk mencoba|fiktif[.]$/i.test(quote) ||
        /^\d+[.]?\s+[A-Z][^.!?]+$/.test(quote) ||
        /^(Document ID|Owner|Effective):/i.test(quote)
      )
        return [];
      seen.add(quote);
      const tokens = [...new Set(words(quote))];
      tokens.forEach((w) => freq.set(w, (freq.get(w) ?? 0) + 1));
      return [{ quote, p, tokens }];
    }),
  );
  const pool = lines
    .map((line) => {
      const score =
        ((/[.!?]$/.test(line.quote) ? 1.4 : 1) *
          line.tokens.reduce(
            (sum, w) => sum + Math.log(1 + (freq.get(w) ?? 1)) + (terms.includes(w) ? 25 : 0),
            0,
          )) /
        Math.sqrt(Math.max(4, line.tokens.length));
      return { ...line, score: score * (line.quote.length > 450 ? 0.45 : 1) };
    })
    .sort((a, b) => b.score - a.score);
  const result: Reference[] = [];
  while (pool.length && result.length < count) {
    const index = pool.findIndex((line) => !result.some((r) => r.page === line.p.page));
    const { quote, p } = pool.splice(Math.max(0, index), 1)[0]!;
    result.push({
      doc: doc.id,
      title: doc.title,
      passage: p.id,
      quote,
      page: p.page,
      key: doc.doc_slug + ":p." + p.page,
    });
  }
  if (!result.length && passages.length) {
    const p = passages[0]!;
    result.push({
      doc: doc.id,
      title: doc.title,
      passage: p.id,
      quote: p.text.slice(0, 400),
      page: p.page,
      key: doc.doc_slug + ":p." + p.page,
    });
  }
  return result.sort((a, b) => a.page - b.page);
}

// Prefer the sentence quoted by the answer, even if it falls beyond the retrieval snippet.
export function citedPassage(source: Reference, passages: Passage[]) {
  if (!source.hint) return source;
  const lines = passages
    .filter((p) => p.page === source.page)
    .flatMap((p) =>
      p.text
        .split(/(?<=[.!?])\s+|\n+/)
        .map((text) => ({ id: p.id, text: text.trim().replace(/^[-*• ]+/, "") })),
    );
  const hint = source.hint.toLowerCase();
  const terms = new Set(words(hint));
  const ranked = lines
    .filter((l) => l.text.length >= 12)
    .map((l) => {
      const tokens = words(l.text);
      const overlap = tokens.filter((w) => terms.has(w)).length;
      return {
        ...l,
        score: hint.includes(l.text.toLowerCase())
          ? 100 + l.text.length
          : overlap / Math.sqrt(1 + tokens.length),
      };
    })
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return best && best.score > 0 ? { ...source, passage: best.id, quote: best.text } : source;
}

// Match passages by shared vocabulary. Only pair distinct, directly cited sentences.
export function compare(left: Reference[], right: Reference[], focus: string) {
  const terms = new Set(words(focus));
  const candidates = [left, right].map((rows) =>
    rows.map((ref) => ({ ref, tokens: new Set(words(ref.quote).filter((w) => !/^\d+$/.test(w))) })),
  );
  const pairs = candidates[0]!
    .flatMap((a) =>
      candidates[1]!.flatMap((b) => {
        const shared = [...a.tokens].filter((w) => b.tokens.has(w));
        if (shared.length < 2 || a.ref.quote === b.ref.quote) return [];
        const score =
          (shared.length + shared.filter((w) => terms.has(w)).length * 5) /
          Math.sqrt(a.tokens.size * b.tokens.size);
        return [{ a: a.ref, b: b.ref, score }];
      }),
    )
    .sort((a, b) => b.score - a.score);
  const refs: Reference[] = [];
  for (const { a, b } of pairs) {
    if (!refs.includes(a) && !refs.includes(b)) refs.push(a, b);
    if (refs.length >= 6) break;
  }
  return refs;
}
