import type {
  ChunkEvidence,
  DocumentIngestResponse,
  DocumentListResponse,
  EvalLatestResponse,
  ExtractResponse,
  ExtractSchemaName,
  HealthResponse,
  ModelTier,
  RetrievalMode,
  TraceListResponse,
  TraceRecord,
} from "./types";

const endpoint = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(
  /\/+$/,
  "",
);

export const API_BASE_URL = endpoint.startsWith("https://") ? "" : endpoint;

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "ERR_API") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      detail?: string | { code?: string; message?: string };
      error?: { code?: string; message?: string };
    };
    if (typeof body.detail === "string") {
      return new ApiError(body.detail, res.status);
    }
    if (body.detail && typeof body.detail === "object") {
      return new ApiError(
        body.detail.message || `HTTP ${res.status}`,
        res.status,
        body.detail.code || "ERR_API",
      );
    }
    if (body.error && typeof body.error === "object") {
      return new ApiError(
        body.error.message || `HTTP ${res.status}`,
        res.status,
        body.error.code || "ERR_API",
      );
    }
  } catch {
    // Ignore invalid JSON body
  }
  return new ApiError(`Request failed with HTTP ${res.status}`, res.status);
}

export type Identity = { id: string; name: string | null };
let current = "";
export async function request(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (current) headers.set("X-Workspace", current);
  const result = await fetch(url, { ...init, credentials: "include", headers, cache: "no-store" });
  if (result.status === 401 && current && current !== "demo" && !url.includes("/account/login"))
    window.location.replace("/");
  return result;
}
export async function who() {
  const person = await fetchJson<Identity>("/api/account");
  current = person.id;
  return person;
}
export function post<T>(url: string, body: unknown) {
  return fetchJson<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: url.endsWith("/workspace") && JSON.stringify(body).length < 25000,
  });
}
export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await request(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/api/health");
}

export function fetchDocuments(): Promise<DocumentListResponse> {
  return fetchJson<DocumentListResponse>("/api/documents");
}

export async function uploadDocument(file: File): Promise<DocumentIngestResponse> {
  const form = new FormData();
  form.append("file", file);
  const res = await request(`${API_BASE_URL}/api/documents`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as DocumentIngestResponse;
}

export function deleteDocument(
  documentId: string,
): Promise<{ deleted_id: string; doc_slug: string }> {
  return fetchJson<{ deleted_id: string; doc_slug: string }>(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { method: "DELETE" },
  );
}

export function fetchTraces(limit = 20): Promise<TraceListResponse> {
  return fetchJson<TraceListResponse>(`/api/traces?limit=${limit}`);
}

export function fetchLatestEval(): Promise<EvalLatestResponse> {
  return fetchJson<EvalLatestResponse>("/api/evals/latest");
}

export function runStructuredExtraction(
  params: {
    query: string;
    schema_name: ExtractSchemaName;
    retrieval_mode: RetrievalMode;
    top_k: number;
    rerank: boolean;
    model_tier: ModelTier;
  },
  signal?: AbortSignal,
): Promise<ExtractResponse> {
  return fetchJson<ExtractResponse>("/api/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal,
  });
}

export interface StreamQueryCallbacks {
  onRetrieval?: (payload: {
    request_id: string;
    chunks: ChunkEvidence[];
    embed_ms?: number;
    retrieve_ms?: number;
  }) => void;
  onToken?: (delta: string) => void;
  onCitations?: (payload: {
    citations_found: string[];
    valid_citations: string[];
    invalid_citations: string[];
    citation_check_passed: boolean;
    refused: boolean;
    refusal_reason: string | null;
    injection_detected: boolean;
  }) => void;
  onTrace?: (trace: TraceRecord) => void;
  onDone?: (requestId: string) => void;
}

export async function streamGroundedQuery(
  params: {
    document_ids?: string[];
    query: string;
    retrieval_mode: RetrievalMode;
    top_k: number;
    rerank: boolean;
    model_tier: ModelTier;
  },
  callbacks: StreamQueryCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await request(`${API_BASE_URL}/api/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ ...params, stream: true }),
    signal,
  });

  if (!res.ok) {
    throw await parseError(res);
  }
  if (!res.body) {
    throw new ApiError("Browser response stream unavailable.", 500, "ERR_STREAM");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawJson = dataLines.join("\n");
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;

    if (eventName === "error") {
      throw new ApiError(
        String(parsed.message || "Query stream failed."),
        502,
        String(parsed.code || "ERR_STREAM"),
      );
    }
    if (eventName === "retrieval" && callbacks.onRetrieval) {
      callbacks.onRetrieval(
        parsed as unknown as {
          request_id: string;
          chunks: ChunkEvidence[];
          embed_ms?: number;
          retrieve_ms?: number;
        },
      );
    } else if (eventName === "token" && callbacks.onToken) {
      callbacks.onToken(String(parsed.delta || ""));
    } else if (eventName === "citations" && callbacks.onCitations) {
      callbacks.onCitations(
        parsed as unknown as {
          citations_found: string[];
          valid_citations: string[];
          invalid_citations: string[];
          citation_check_passed: boolean;
          refused: boolean;
          refusal_reason: string | null;
          injection_detected: boolean;
        },
      );
    } else if (eventName === "trace" && callbacks.onTrace) {
      callbacks.onTrace(parsed as unknown as TraceRecord);
    } else if (eventName === "done" && callbacks.onDone) {
      callbacks.onDone(String(parsed.request_id || ""));
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf("\n\n");
    while (separatorIdx !== -1) {
      const block = buffer.slice(0, separatorIdx).trim();
      buffer = buffer.slice(separatorIdx + 2);
      if (block) {
        processBlock(block);
      }
      separatorIdx = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) {
    processBlock(buffer.trim());
  }
}

export type Passage = { id: string; text: string; page: number; section: string };
export function fetchPassages(id: string) {
  return fetchJson<Passage[]>(`/api/documents/${encodeURIComponent(id)}/passages`);
}
