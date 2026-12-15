export interface TextSegment {
  kind: "text" | "citation";
  value: string;
  citationKey?: string;
}

const CITATION_REGEX = /\[([a-z0-9][a-z0-9_-]{1,79})\s*:\s*p\.?\s*(\d+)\]/gi;

/**
 * Split answer prose into plain text and normalized inline `[doc_slug:p.X]` citation tokens.
 */
export function parseCitationSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(CITATION_REGEX)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    const slug = (match[1] || "").toLowerCase();
    const page = Number(match[2] || "1");
    const key = `${slug}:p.${page}`;
    segments.push({
      kind: "citation",
      value: `[${key}]`,
      citationKey: key,
    });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) });
  }

  return segments;
}
