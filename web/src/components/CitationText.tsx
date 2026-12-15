"use client";

import { parseCitationSegments } from "@/lib/citations";

interface CitationTextProps {
  text: string;
  validCitationKeys: Set<string>;
  activeCitation: string | null;
  onSelectCitation: (citationKey: string) => void;
}

export function CitationText({
  text,
  validCitationKeys,
  activeCitation,
  onSelectCitation,
}: CitationTextProps) {
  const segments = parseCitationSegments(text);

  return (
    <div className="max-w-[68ch] whitespace-pre-wrap text-[14px] leading-relaxed text-ink">
      {segments.map((seg, idx) => {
        if (seg.kind === "text") {
          return <span key={idx}>{seg.value}</span>;
        }
        const key = (seg.citationKey || "").toLowerCase();
        const isValid = validCitationKeys.size === 0 || validCitationKeys.has(key);
        const isActive = activeCitation?.toLowerCase() === key;

        return (
          <button
            key={`${key}-${idx}`}
            type="button"
            onClick={() => onSelectCitation(key)}
            onMouseEnter={() => onSelectCitation(key)}
            title={
              isValid
                ? `Inspect retrieved chunk ${key}`
                : `Unverified citation ${key} — not in retrieved top-K context`
            }
            className={[
              "mx-0.5 inline-flex items-center rounded-[2px] border px-1.5 py-0.5 align-baseline font-mono text-xs font-medium transition-colors duration-100",
              isValid
                ? isActive
                  ? "border-signal bg-signal text-signal-fg"
                  : "border-signal/35 bg-signal-subtle text-signal hover:border-signal"
                : "border-err/40 bg-err-subtle text-err",
            ].join(" ")}
          >
            {seg.value}
          </button>
        );
      })}
    </div>
  );
}
