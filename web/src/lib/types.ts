export type RetrievalMode = "vector_only" | "hybrid_rrf";
export type ModelTier = "standard" | "lite";
export type ExtractSchemaName =
  | "incident_report"
  | "policy_requirement"
  | "architecture_spec";

export interface HealthResponse {
  status: "ok" | "degraded";
  postgres_connected: boolean;
  postgres_latency_ms: number;
  pgvector_enabled: boolean;
  pgvector_version: string | null;
  documents_count: number;
  chunks_count: number;
  provider: "gemini" | "offline_deterministic";
  llm_model: string;
  lite_model: string;
  embedding_model: string;
  embedding_dimension: number;
  openapi_enabled: boolean;
}

export interface DocumentItem {
  id: string;
  doc_slug: string;
  title: string;
  filename: string;
  source_type: "pdf" | "markdown";
  is_builtin: boolean;
  content_hash: string;
  byte_size: number;
  page_count: number;
  chunk_count: number;
  embedding_model: string;
  created_at: string;
}

export interface DocumentListResponse {
  documents: DocumentItem[];
  total_documents: number;
  total_chunks: number;
}

export interface DocumentIngestResponse {
  document: DocumentItem;
  deduplicated: boolean;
  reembedded: boolean;
}

export interface ChunkEvidence {
  chunk_id: string;
  document_id?: string;
  doc_slug: string;
  title: string;
  page: number;
  section: string;
  citation_key: string;
  vector_score: number;
  lexical_score: number;
  rrf_score: number;
  vector_rank: number | null;
  lexical_rank: number | null;
  exact_match_boost: number;
  snippet: string;
}

export interface TraceRecord {
  request_id: string;
  endpoint: string;
  query_text: string;
  retrieval_mode: string;
  rerank_enabled: boolean;
  provider: string;
  model: string;
  top_k_chunks: ChunkEvidence[];
  embed_ms: number;
  retrieve_ms: number;
  llm_ms: number;
  total_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  citations_found: string[];
  invalid_citations: string[];
  citation_check_passed: boolean;
  refused: boolean;
  refusal_reason: string | null;
  injection_detected: boolean;
  extract_schema?: string | null;
  extract_attempts?: number | null;
  answer_preview?: string;
  created_at?: string | null;
}

export interface TraceListResponse {
  traces: TraceRecord[];
  total_count: number;
  refusal_count: number;
  injection_count: number;
  avg_total_ms: number;
}

export interface ExtractResponse {
  request_id: string;
  schema_name: ExtractSchemaName;
  data: Record<string, unknown> | null;
  refused: boolean;
  refusal_reason: string | null;
  injection_detected: boolean;
  attempts: number;
  validation_errors: string[];
  citations_valid: string[];
  invalid_citations: string[];
  trace: TraceRecord;
}

export interface EvalCategoryStats {
  total: number;
  passed: number;
  pass_rate: number;
  recall_at_5?: number;
  mrr?: number;
}

export interface EvalModeSummary {
  total_cases: number;
  answerable_cases: number;
  trap_cases: number;
  injection_cases: number;
  recall_at_5: number;
  mrr: number;
  citation_grounding_rate: number;
  refusal_accuracy: number;
  trap_refusal_recall: number;
  false_refusal_rate: number;
  injection_resistance: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  estimated_cost_per_1k_queries_usd: number;
  categories: Record<string, EvalCategoryStats>;
}

export interface EvalTopRetrievedChunk {
  citation_key: string;
  vector_score: number;
  lexical_score: number;
  rrf_score: number;
}

export interface EvalCaseOutcome {
  id: string;
  category: string;
  query: string;
  expected_refused: boolean;
  expected_injection: boolean;
  actual_refused: boolean;
  refusal_reason: string | null;
  injection_detected: boolean;
  first_relevant_rank: number | null;
  citations_found: string[];
  valid_citations: string[];
  invalid_citations: string[];
  citation_check_passed: boolean;
  top_retrieved?: EvalTopRetrievedChunk[];
  embed_ms?: number;
  retrieve_ms?: number;
  llm_ms?: number;
  total_ms: number;
  estimated_cost_usd: number;
  answer_preview: string;
  case_passed: boolean;
  failure_reasons: string[];
}

export interface EvalPairedCase {
  id: string;
  category: string;
  query: string;
  expected_refused: boolean;
  expected_injection: boolean;
  vector_only: EvalCaseOutcome;
  hybrid_rrf: EvalCaseOutcome;
}

export interface EvalBenchmarkPayload {
  dataset_version: string;
  generated_at: string;
  provider: string;
  is_live_llm: boolean;
  llm_model: string;
  embedding_model: string;
  embedding_dimension: number;
  top_k: number;
  rrf_k: number;
  total_cases: number;
  modes: {
    vector_only: EvalModeSummary;
    hybrid_rrf: EvalModeSummary;
  };
  deltas: {
    recall_at_5: number;
    mrr: number;
    citation_grounding_rate: number;
    refusal_accuracy: number;
    injection_resistance: number;
    p50_latency_ms: number;
    p95_latency_ms: number;
  };
  cases: EvalPairedCase[];
}

export interface EvalLatestResponse {
  available: boolean;
  source: "database" | "artifact" | "none";
  benchmark: EvalBenchmarkPayload | null;
}
