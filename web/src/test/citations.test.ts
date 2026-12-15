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

  it("parses grouped multi-citation brackets into individual citation segments", () => {
    const segs = parseCitationSegments(
      "HNSW uses m=16 [postgresql-pgvector-operations:p.3, production-rag-architecture-guide:p.4] " +
        "and policies [api-security:p.1; api-security:p.2] plus shorthand [doc-a:p.1, p.2]."
    );
    const citations = segs.filter((s) => s.kind === "citation");
    expect(citations.map((c) => c.citationKey)).toEqual([
      "postgresql-pgvector-operations:p.3",
      "production-rag-architecture-guide:p.4",
      "api-security:p.1",
      "api-security:p.2",
      "doc-a:p.1",
      "doc-a:p.2",
    ]);
    expect(citations[0]?.value).toBe("[postgresql-pgvector-operations:p.3]");
    expect(citations[1]?.value).toBe("[production-rag-architecture-guide:p.4]");
  });

  it("leaves plain text and non-citation brackets untouched", () => {
    const segs = parseCitationSegments(
      "Abstained [redacted-tag] — see [note, table 2] and [p.4]."
    );
    expect(segs).toEqual([
      { kind: "text", value: "Abstained [redacted-tag] — see [note, table 2] and [p.4]." },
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
