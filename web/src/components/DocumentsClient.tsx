"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, deleteDocument, fetchDocuments, uploadDocument } from "@/lib/api";
import { formatBytes, formatShortHash } from "@/lib/format";
import type { DocumentItem } from "@/lib/types";
import { IconSearch, IconShield, IconTrash, IconUpload } from "./Icons";

import { CloudUpload, FileText, FileCode2 } from "lucide-react";

const MAX_BYTES = 10 * 1024 * 1024;

export function DocumentsClient() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [totalChunks, setTotalChunks] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [filterScope, setFilterScope] = useState<"all" | "seed" | "custom">("all");
  const [searchTerm, setSearchTerm] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDocuments();
      setDocuments(data.documents);
      setTotalChunks(data.total_chunks);
      window.dispatchEvent(new Event("corpus-change"));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Could not load indexed documents. Verify the backend API is reachable.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchDocuments()
      .then((data) => {
        if (!cancelled) {
          setDocuments(data.documents);
          setTotalChunks(data.total_chunks);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? `${err.code}: ${err.message}`
              : "Could not load indexed documents. Verify the backend API is reachable.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setStatusNotice(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".md") && !lower.endsWith(".markdown")) {
      setError("Unsupported file extension. Upload a .pdf or .md/.markdown document.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("File exceeds the 10 MB upload limit.");
      return;
    }

    setUploading(true);
    try {
      const res = await uploadDocument(file);
      setStatusNotice(
        res.deduplicated
          ? `Deduplicated "${res.document.filename}" via SHA-256 content hash (${res.document.chunk_count} existing chunks).`
          : `Indexed "${res.document.filename}" (${res.document.page_count} pages, ${res.document.chunk_count} chunks).`,
      );
      await loadDocuments();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Document upload failed. Verify file format and retry.",
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (doc: DocumentItem) => {
    if (doc.is_builtin) return;
    setDeletingId(doc.id);
    setError(null);
    setStatusNotice(null);
    try {
      await deleteDocument(doc.id);
      window.dispatchEvent(new Event("corpus-change"));
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      setTotalChunks((prev) => Math.max(0, prev - doc.chunk_count));
      setStatusNotice(`Removed "${doc.filename}" and cascaded ${doc.chunk_count} chunks.`);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to delete document. Retry in a moment.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  const filteredDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return documents.filter((doc) => {
      if (filterScope === "seed" && !doc.is_builtin) return false;
      if (filterScope === "custom" && doc.is_builtin) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.doc_slug.toLowerCase().includes(q) ||
        doc.filename.toLowerCase().includes(q)
      );
    });
  }, [documents, filterScope, searchTerm]);

  const seedCount = useMemo(() => documents.filter((d) => d.is_builtin).length, [documents]);
  const customCount = documents.length - seedCount;

  const renderActionControl = (doc: DocumentItem) => {
    if (doc.is_builtin) {
      return (
        <span
          title="Built-in seed corpus documents are read-only and cannot be deleted."
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border border-hairline bg-surface-subtle px-2 py-1 font-mono text-xs text-ink-secondary"
        >
          <IconShield className="h-3.5 w-3.5 shrink-0" />
          <span>Protected seed</span>
        </span>
      );
    }

    if (confirmDeleteId === doc.id) {
      return (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            disabled={deletingId === doc.id}
            onClick={() => handleDelete(doc)}
            className="rounded-[2px] border border-err bg-err px-2.5 py-1 font-mono text-xs text-white transition-colors duration-100 hover:opacity-90"
          >
            {deletingId === doc.id ? "Deleting..." : "Confirm"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteId(null)}
            className="rounded-[2px] border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary hover:border-hairline-strong hover:text-ink"
          >
            Cancel
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => setConfirmDeleteId(doc.id)}
        aria-label={`Delete ${doc.title}`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-transparent text-ink-secondary transition-colors duration-100 hover:border-err/40 hover:bg-err-subtle hover:text-err"
      >
        <IconTrash className="h-4 w-4" />
      </button>
    );
  };

  return (
    <div className="wrap space-y-6">
      <div className="intro">
        <div>
          <h1>Indexed documents</h1>
          <p>Manage the sources used for retrieval and citations.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] tabular-nums text-ink-secondary">
          <span className="rounded-[2px] border border-hairline bg-surface px-2 py-0.5 text-ink">
            {documents.length} documents
          </span>
          <span className="rounded-[2px] border border-hairline bg-surface px-2 py-0.5">
            {totalChunks} chunks
          </span>
        </div>
      </div>

      {/* Drag & drop ingestion bay */}
      <section
        aria-label="Upload PDF or Markdown document"
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragging) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          void handleFile(dropped);
        }}
        className={[
          "dropzone flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed p-7 transition-colors duration-100",
          isDragging
            ? "border-signal bg-signal-subtle"
            : "border-hairline-strong bg-surface hover:border-signal/60",
        ].join(" ")}
      >
        <div className="flex items-center gap-4">
          <span className="file-mark">
            <CloudUpload />
          </span>
          <div>
            <p className="text-[16px] font-medium text-ink">
              {isDragging
                ? "Drop PDF or Markdown file to index"
                : "Drop a PDF or Markdown file here"}
            </p>
            <p className="text-[13px] text-ink-secondary">
              Up to 10 MB per file. Duplicate content is detected automatically.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            id="document-upload-input"
            type="file"
            accept=".pdf,.md,.markdown"
            onChange={(e) => void handleFile(e.target.files?.[0])}
            className="sr-only"
          />
          <label
            htmlFor="document-upload-input"
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[4px] bg-signal px-4 py-1.5 text-[13px] font-medium text-signal-fg transition-colors duration-100 hover:bg-signal-hover active:translate-y-px"
          >
            <IconUpload className="h-4 w-4" />
            <span>{uploading ? "Indexing chunks..." : "Upload document"}</span>
          </label>
        </div>
      </section>

      {statusNotice ? (
        <div
          role="status"
          className="rounded-[4px] border border-ok/40 bg-ok-subtle px-4 py-2.5 text-[13px] text-ok"
        >
          {statusNotice}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-err/40 bg-err-subtle px-4 py-2.5 text-[13px] text-err"
        >
          <span>{error}</span>
          <button type="button" onClick={loadDocuments} className="font-mono text-xs underline">
            Retry
          </button>
        </div>
      ) : null}

      {/* Inventory filter bar + responsive list */}
      <section className="panel-surface overflow-hidden">
        {!loading && documents.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
            <div
              role="group"
              aria-label="Filter documents by origin"
              className="inline-flex rounded-[4px] border border-hairline bg-surface-subtle p-0.5 font-mono text-xs"
            >
              {(
                [
                  { id: "all", label: `All (${documents.length})` },
                  { id: "seed", label: `Seed (${seedCount})` },
                  { id: "custom", label: `Uploaded (${customCount})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={filterScope === opt.id}
                  onClick={() => setFilterScope(opt.id)}
                  className={[
                    "rounded-[2px] px-2.5 py-1 transition-colors duration-100",
                    filterScope === opt.id
                      ? "bg-surface font-medium text-signal"
                      : "text-ink-secondary hover:text-ink",
                  ].join(" ")}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-secondary" />
              <input
                type="search"
                aria-label="Filter indexed documents"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search title, slug, filename..."
                className="w-full rounded-[4px] border border-hairline bg-canvas py-1.5 pr-3 pl-8 text-[13px] text-ink placeholder:text-ink-secondary/70 focus:border-signal"
              />
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading documents">
            {[0, 1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-12 w-full animate-pulse rounded-[2px] bg-surface-subtle"
              />
            ))}
          </div>
        ) : error && documents.length === 0 ? null : documents.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-[14px] font-medium text-ink">No documents indexed yet</p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Upload a technical PDF or Markdown document above to build the pgvector HNSW and
              PostgreSQL full-text index.
            </p>
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="space-y-2 p-8 text-center">
            <p className="text-[13px] text-ink-secondary">
              No indexed documents match the active filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilterScope("all");
                setSearchTerm("");
              }}
              className="rounded-[2px] border border-hairline bg-canvas px-3 py-1 font-mono text-xs text-ink hover:border-hairline-strong"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <>
            {/* Mobile stacked cards (< md) — guarantees Protected seed / actions stay visible at 375px */}
            <ul className="divide-y divide-hairline md:hidden">
              {filteredDocs.map((doc) => (
                <li key={doc.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-ink break-words">{doc.title}</p>
                      <p className="mt-0.5 font-mono text-xs text-ink-secondary break-all">
                        {doc.doc_slug} · {doc.filename}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-ink-secondary">
                    <span className="uppercase tracking-wider">{doc.source_type}</span>
                    <span>{doc.page_count} pages</span>
                    <span className="text-ink">{doc.chunk_count} chunks</span>
                    <span>{formatBytes(doc.byte_size)}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
                    <div className="font-mono text-xs text-ink-secondary">
                      {formatShortHash(doc.content_hash)} · {doc.embedding_model}
                    </div>
                    <div>{renderActionControl(doc)}</div>
                  </div>
                </li>
              ))}
            </ul>

            {/* Desktop ledger table (>= md) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-hairline bg-surface-subtle">
                    <th className="px-4 py-2.5 instrument-label">Document</th>
                    <th className="px-3 py-2.5 instrument-label">Type</th>
                    <th className="px-3 py-2.5 text-right instrument-label">Pages</th>
                    <th className="px-3 py-2.5 text-right instrument-label">Chunks</th>
                    <th className="px-3 py-2.5 text-right instrument-label">Size</th>
                    <th className="px-3 py-2.5 instrument-label">Index details</th>
                    <th className="px-4 py-2.5 text-right instrument-label">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {filteredDocs.map((doc) => {
                    const chunkShare =
                      totalChunks > 0 ? Math.max(4, (doc.chunk_count / totalChunks) * 100) : 0;
                    return (
                      <tr
                        key={doc.id}
                        className="transition-colors duration-100 hover:bg-canvas/70"
                      >
                        <td className="px-4 py-3 align-middle">
                          <div className="flex items-center gap-3">
                            <span
                              className={doc.source_type === "pdf" ? "file-mark pdf" : "file-mark"}
                            >
                              {doc.source_type === "pdf" ? (
                                <FileText size={19} />
                              ) : (
                                <FileCode2 size={19} />
                              )}
                            </span>
                            <div>
                              <strong className="font-semibold">{doc.title}</strong>
                              <p className="mt-1 text-xs text-ink-secondary break-all">
                                {doc.filename}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle font-mono text-xs uppercase tracking-wider text-ink-secondary">
                          {doc.source_type}
                        </td>
                        <td className="px-3 py-3 align-middle text-right font-mono tabular-nums text-ink">
                          {doc.page_count}
                        </td>
                        <td className="px-3 py-3 align-middle text-right font-mono tabular-nums text-ink">
                          <div>{doc.chunk_count}</div>
                          <div
                            className="mt-1 ml-auto h-1 w-12 overflow-hidden rounded-[2px] bg-surface-subtle"
                            title={`${Math.round(chunkShare)}% of index`}
                            aria-hidden="true"
                          >
                            <div className="h-full bg-signal" style={{ width: `${chunkShare}%` }} />
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle text-right font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                          {formatBytes(doc.byte_size)}
                        </td>
                        <td className="px-3 py-3 align-middle font-mono text-xs text-ink-secondary">
                          <details className="max-w-44 break-all">
                            <summary className="cursor-pointer text-signal">Metadata</summary>
                            <p>Slug · {doc.doc_slug}</p>
                            <p>SHA-256 · {doc.content_hash}</p>
                            <p>Model · {doc.embedding_model}</p>
                          </details>
                        </td>
                        <td className="px-4 py-3 align-middle text-right">
                          {renderActionControl(doc)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
