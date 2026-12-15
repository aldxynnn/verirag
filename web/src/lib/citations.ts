export interface TextSegment {
  kind: "text" | "citation";
  value: string;
  citationKey?: string;
}

const BRACKET_GROUP_REGEX = /\[([^\[\]\n]+)\]/g;
const SINGLE_CITATION_REGEX = /^([a-z0-9][a-z0-9_-]{1,79})\s*:\s*p\.?\s*(\d+)$/i;
const SAME_DOC_PAGE_REGEX = /^p\.?\s*(\d+)$/i;
const CITATION_SPLIT_REGEX = /\s*[,;]\s*/;

function parseBracketCitations(inner: string): string[] {
  const trimmed = inner.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(CITATION_SPLIT_REGEX);
  const keys: string[] = [];
  let lastSlug: string | null = null;

  for (const part of parts) {
    const fullMatch = SINGLE_CITATION_REGEX.exec(part);
    if (fullMatch) {
      const slug = (fullMatch[1] || "").toLowerCase();
      const page = Number(fullMatch[2] || "1");
      lastSlug = slug;
      keys.push(`${slug}:p.${page}`);
      continue;
    }
    if (lastSlug) {
      const pageMatch = SAME_DOC_PAGE_REGEX.exec(part);
      if (pageMatch) {
        const page = Number(pageMatch[1] || "1");
        keys.push(`${lastSlug}:p.${page}`);
        continue;
      }
    }
    return [];
  }

  return keys;
}

/**
 * Split answer prose into plain text and normalized inline `[doc_slug:p.X]` citation tokens,
 * expanding grouped brackets such as `[docA:p.3, docB:p.2]` into individual clickable chips.
 */
export function parseCitationSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(BRACKET_GROUP_REGEX)) {
    const keys = parseBracketCitations(match[1] || "");
    if (keys.length === 0) {
      continue;
    }
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    for (const key of keys) {
      segments.push({
        kind: "citation",
        value: `[${key}]`,
        citationKey: key,
      });
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) });
  }

  return segments;
}
