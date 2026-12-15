import { describe, expect, it } from "vitest";
import { parseCitationSegments } from "@/lib/citations";
import { formatBytes, formatDeltaPct, formatMs, formatPct, formatUsd } from "@/lib/format";

describe("parseCitationSegments", () => {
  it("parses multiple inline citations and normalizes spacing/case", () => {
    const segs = parseCitationSegments(
      "SEV-1 requires 15m ack [API-Security-Incident-Policy: p.1] and RL-TIER-A is 60 rpm [deployment-slo-checklist:p.2]."
    );
    const citations = segs.filter((s) => s.kind === "citation");
    expect(citations).toHaveLength(2);
    expect(citations[0]?.citationKey).toBe("api-security-incident-policy:p.1");
    expect(citations[1]?.citationKey).toBe("deployment-slo-checklist:p.2");
  });

  it("leaves plain text untouched when no citation markers exist", () => {
    const segs = parseCitationSegments("Abstained — insufficient supporting evidence.");
    expect(segs).toEqual([
      { kind: "text", value: "Abstained — insufficient supporting evidence." },
    ]);
  });
});

describe("format helpers", () => {
  it("formats timing, cost, bytes, and percentages consistently", () => {
    expect(formatMs(1284.4)).toBe("1,284 ms");
    expect(formatMs(4.25)).toBe("4.3 ms");
    expect(formatUsd(0.00125, 5)).toBe("$0.00125");
    expect(formatPct(0.867)).toBe("86.7%");
    expect(formatDeltaPct(0.143)).toBe("+14.3 pp");
    expect(formatBytes(4878)).toBe("4.8 KB");
  });
});
