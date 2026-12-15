"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, deleteDocument, fetchDocuments, uploadDocument } from "@/lib/api";
import { formatBytes, formatShortHash } from "@/lib/format";
import type { DocumentItem } from "@/lib/types";
import { IconShield, IconTrash, IconUpload } from "./Icons";

const MAX_BYTES = 10 * 1024 * 1024;

export function DocumentsClient() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [totalChunks, setTotalChunks] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDocuments();
      setDocuments(data.documents);
      setTotalChunks(data.total_chunks);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Could not load indexed documents. Verify the backend API is reachable."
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
              : "Could not load indexed documents. Verify the backend API is reachable."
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
          : `Indexed "${res.document.filename}" (${res.document.page_count} pages, ${res.document.chunk_count} chunks).`
      );
      await loadDocuments();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Document upload failed. Verify file format and retry."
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
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      setTotalChunks((prev) => Math.max(0, prev - doc.chunk_count));
      setStatusNotice(`Removed "${doc.filename}" and cascaded ${doc.chunk_count} chunks.`);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to delete document. Retry in a moment."
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1180px] space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-4">
        <div>
          <p className="instrument-label">Corpus ingestion &amp; index inventory</p>
          <h1 className="mt-1 text-[20px] font-semibold tracking-tight text-ink">
            Indexed documents
          </h1>
        </div>
        <div className="flex items-center gap-4 font-mono text-[12px] tabular-nums text-ink-secondary">
          <span>{documents.length} documents</span>
          <span>·</span>
          <span>{totalChunks} chunks (HNSW + GIN)</span>
        </div>
      </div>

      {/* Upload strip */}
      <section
        aria-label="Upload PDF or Markdown document"
        className="flex flex-wrap items-center justify-between gap-4 rounded-[4px] border border-hairline bg-surface p-4"
      >
        <div className="space-y-1">
          <p className="text-[14px] font-medium text-ink">
            Ingest PDF or Markdown (max 10 MB)
          </p>
          <p className="text-[13px] text-ink-secondary">
            Enforces strict magic-byte validation, structure-aware chunking (380-token target,
            64-token overlap), and SHA-256 deduplication.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            id="document-upload-input"
            type="file"
            accept=".pdf,.md,.markdown"
            onChange={(e) => handleFile(e.target.files?.[0])}
            className="sr-only"
          />
          <label
            htmlFor="document-upload-input"
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-[4px] bg-signal px-4 py-1.5 text-[13px] font-medium text-signal-fg transition-colors duration-100 hover:bg-signal-hover"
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
          <button
            type="button"
            onClick={loadDocuments}
            className="font-mono text-xs underline"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Inventory table */}
      <section className="overflow-hidden rounded-[4px] border border-hairline bg-surface">
        {loading ? (
          <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading documents">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="h-10 w-full animate-pulse rounded-[2px] bg-surface-subtle" />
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
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-hairline bg-surface-subtle">
                  <th className="px-4 py-2.5 instrument-label">Document &amp; slug</th>
                  <th className="px-3 py-2.5 instrument-label">Type</th>
                  <th className="px-3 py-2.5 text-right instrument-label">Pages</th>
                  <th className="px-3 py-2.5 text-right instrument-label">Chunks</th>
                  <th className="px-3 py-2.5 text-right instrument-label">Size</th>
                  <th className="px-3 py-2.5 instrument-label">SHA-256 / model</th>
                  <th className="px-4 py-2.5 text-right instrument-label">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {documents.map((doc) => (
                  <tr key={doc.id} className="hover:bg-canvas/70">
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink break-words">{doc.title}</span>
                        {doc.is_builtin ? (
                          <span className="rounded-[2px] border border-hairline bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-ink-secondary">
                            seed corpus
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-ink-secondary break-all">
                        {doc.doc_slug} · {doc.filename}
                      </p>
                    </td>
                    <td className="px-3 py-3 align-top font-mono text-xs uppercase tracking-wider text-ink-secondary">
                      {doc.source_type}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-mono tabular-nums text-ink">
                      {doc.page_count}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-mono tabular-nums text-ink">
                      {doc.chunk_count}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-mono tabular-nums text-ink-secondary">
                      {formatBytes(doc.byte_size)}
                    </td>
                    <td className="px-3 py-3 align-top font-mono text-xs text-ink-secondary">
                      <div>{formatShortHash(doc.content_hash)}</div>
                      <div className="text-xs">{doc.embedding_model}</div>
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      {doc.is_builtin ? (
                        <span
                          title="Built-in seed corpus documents are read-only and cannot be deleted."
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border border-hairline bg-surface-subtle px-2 py-1 font-mono text-xs text-ink-secondary"
                        >
                          <IconShield className="h-3.5 w-3.5 shrink-0" />
                          <span>Protected seed</span>
                        </span>
                      ) : confirmDeleteId === doc.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === doc.id}
                            onClick={() => handleDelete(doc)}
                            className="rounded-[2px] border border-err bg-err px-2 py-1 font-mono text-xs text-white"
                          >
                            {deletingId === doc.id ? "Deleting..." : "Confirm"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-[2px] border border-hairline px-2 py-1 font-mono text-xs text-ink-secondary"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(doc.id)}
                          aria-label={`Delete ${doc.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-transparent text-ink-secondary transition-colors duration-100 hover:border-err/40 hover:bg-err-subtle hover:text-err"
                        >
                          <IconTrash className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
