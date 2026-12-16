import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CitationText } from "@/components/CitationText";
import { JsonViewer } from "@/components/JsonViewer";
import { LatencyBar } from "@/components/LatencyBar";
import { TraceInspector } from "@/components/TraceInspector";
import type { TraceRecord } from "@/lib/types";

describe("CitationText", () => {
  it("renders interactive citation chips and triggers selection callback", () => {
    const onSelect = vi.fn();
    render(
      <CitationText
        text="HNSW uses m=16 [production-rag-architecture-guide:p.3] and invalid [fake:p.9]."
        validCitationKeys={new Set(["production-rag-architecture-guide:p.3"])}
        activeCitation={null}
        onSelectCitation={onSelect}
      />
    );

    const validChip = screen.getByRole("button", {
      name: "[production-rag-architecture-guide:p.3]",
    });
    const invalidChip = screen.getByRole("button", { name: "[fake:p.9]" });
    expect(validChip).toHaveAttribute("title", expect.stringContaining("Inspect retrieved chunk"));
    expect(invalidChip).toHaveAttribute("title", expect.stringContaining("Unverified citation"));

    fireEvent.click(validChip);
    expect(onSelect).toHaveBeenCalledWith("production-rag-architecture-guide:p.3");
  });

  it("renders grouped multi-citations as independent clickable chips", () => {
    const onSelect = vi.fn();
    render(
      <CitationText
        text="Parameters are defined in [docA:p.3, docB:p.2]."
        validCitationKeys={new Set(["doca:p.3", "docb:p.2"])}
        activeCitation={null}
        onSelectCitation={onSelect}
      />
    );

    const chipA = screen.getByRole("button", { name: "[doca:p.3]" });
    const chipB = screen.getByRole("button", { name: "[docb:p.2]" });
    fireEvent.click(chipA);
    fireEvent.click(chipB);
    expect(onSelect).toHaveBeenNthCalledWith(1, "doca:p.3");
    expect(onSelect).toHaveBeenNthCalledWith(2, "docb:p.2");
  });

  it("renders inline markdown bold, code, and bullet lists cleanly without raw markers", () => {
    render(
      <CitationText
        text={
          "Exceeding **RL-TIER-A** returns `ERR_RATE_4291` [deployment-slo-checklist:p.2].\n\n- Action one with `VACUUM ANALYZE`\n- Action two with **pgvector**"
        }
        validCitationKeys={new Set(["deployment-slo-checklist:p.2"])}
        activeCitation={null}
        onSelectCitation={vi.fn()}
      />
    );

    expect(screen.getByText("RL-TIER-A").tagName).toBe("STRONG");
    expect(screen.getByText("ERR_RATE_4291").tagName).toBe("CODE");
    expect(screen.getByText("VACUUM ANALYZE").tagName).toBe("CODE");
    expect(screen.getByText("pgvector").tagName).toBe("STRONG");
    expect(screen.queryByText(/\*\*RL-TIER-A\*\*/)).not.toBeInTheDocument();
  });
});

describe("JsonViewer", () => {
  it("renders structured fields with clickable citations and switches to raw JSON", () => {
    const onSelect = vi.fn();
    render(
      <JsonViewer
        data={{
          incident_id: "INC-2026-0819",
          severity: "SEV-2",
          citations: ["incident-postmortem-2026-q3-search:p.1"],
        }}
        activeCitation={null}
        onSelectCitation={onSelect}
      />
    );

    expect(screen.getByText("INC-2026-0819")).toBeInTheDocument();
    const citeBtn = screen.getByRole("button", {
      name: "[incident-postmortem-2026-q3-search:p.1]",
    });
    fireEvent.click(citeBtn);
    expect(onSelect).toHaveBeenCalledWith("incident-postmortem-2026-q3-search:p.1");

    fireEvent.click(screen.getByRole("tab", { name: /Raw JSON/i }));
    expect(screen.getByText(/"incident_id"/)).toBeInTheDocument();
  });
});

describe("LatencyBar", () => {
  it("displays stage timing breakdown and total latency", () => {
    render(<LatencyBar embedMs={120} retrieveMs={18} llmMs={860} totalMs={998} />);
    expect(screen.getByText("998 ms total")).toBeInTheDocument();
    expect(screen.getByText("emb 120 ms")).toBeInTheDocument();
    expect(screen.getByText("ret 18 ms")).toBeInTheDocument();
    expect(screen.getByText("llm 860 ms")).toBeInTheDocument();
  });
});

describe("TraceInspector", () => {
  it("renders empty state when no trace or chunks exist", () => {
    render(
      <TraceInspector
        trace={null}
        liveChunks={[]}
        recentTraces={[]}
        activeCitation={null}
        onSelectCitation={vi.fn()}
        onSelectTrace={vi.fn()}
        isStreaming={false}
      />
    );
    expect(screen.getByText("No active request trace")).toBeInTheDocument();
  });

  it("renders trace telemetry, chunk scores, and exact-token boost", () => {
    const trace: TraceRecord = {
      request_id: "qry-abc123456789",
      endpoint: "query",
      query_text: "What causes ERR_RATE_4291?",
      retrieval_mode: "hybrid_rrf",
      rerank_enabled: true,
      provider: "gemini",
      model: "gemini-3.8-flash",
      top_k_chunks: [
        {
          chunk_id: "c1",
          doc_slug: "deployment-slo-checklist",
          title: "Deployment SLO Checklist",
          page: 2,
          section: "Rate Limit Quotas",
          citation_key: "deployment-slo-checklist:p.2",
          vector_score: 0.742,
          lexical_score: 0.618,
          rrf_score: 0.0241,
          vector_rank: 2,
          lexical_rank: 1,
          exact_match_boost: 0.0025,
          snippet: "Exceeding RL-TIER-A returns HTTP 429 with error code ERR_RATE_4291.",
        },
      ],
      embed_ms: 145,
      retrieve_ms: 19,
      llm_ms: 780,
      total_ms: 944,
      prompt_tokens: 912,
      completion_tokens: 134,
      estimated_cost_usd: 0.00237,
      citations_found: ["deployment-slo-checklist:p.2"],
      invalid_citations: [],
      citation_check_passed: true,
      refused: false,
      refusal_reason: null,
      injection_detected: false,
    };

    render(
      <TraceInspector
        trace={trace}
        liveChunks={trace.top_k_chunks}
        recentTraces={[trace]}
        activeCitation="deployment-slo-checklist:p.2"
        onSelectCitation={vi.fn()}
        onSelectTrace={vi.fn()}
        isStreaming={false}
      />
    );

    expect(screen.getByText("qry-abc123456789")).toBeInTheDocument();
    expect(screen.getByText("citations verified")).toBeInTheDocument();
    expect(screen.getByText("[deployment-slo-checklist:p.2]")).toBeInTheDocument();
    expect(screen.getByText("exact-token boost +0.0025")).toBeInTheDocument();
  });
});
