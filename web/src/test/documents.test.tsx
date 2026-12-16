import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentsClient } from "@/components/DocumentsClient";
import * as api from "@/lib/api";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    fetchDocuments: vi.fn(),
    deleteDocument: vi.fn(),
    uploadDocument: vi.fn(),
  };
});

describe("DocumentsClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders read-only Protected seed badge for built-in docs and delete action for custom docs", async () => {
    vi.mocked(api.fetchDocuments).mockResolvedValue({
      documents: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          doc_slug: "production-rag-architecture-guide",
          title: "Production RAG Architecture Guide",
          filename: "01-production-rag-architecture.md",
          source_type: "markdown",
          is_builtin: true,
          content_hash: "a".repeat(64),
          byte_size: 4820,
          page_count: 5,
          chunk_count: 8,
          embedding_model: "gemini-embedding-2",
          created_at: "2026-12-15T20:00:00Z",
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          doc_slug: "team-oncall-notes",
          title: "Team On-Call Notes",
          filename: "team-oncall-notes.md",
          source_type: "markdown",
          is_builtin: false,
          content_hash: "b".repeat(64),
          byte_size: 1420,
          page_count: 1,
          chunk_count: 2,
          embedding_model: "gemini-embedding-2",
          created_at: "2026-12-15T21:00:00Z",
        },
      ],
      total_documents: 2,
      total_chunks: 10,
    });
    vi.mocked(api.deleteDocument).mockResolvedValue({
      deleted_id: "00000000-0000-4000-8000-000000000002",
      doc_slug: "team-oncall-notes",
    });

    render(<DocumentsClient />);

    await waitFor(() => {
      expect(screen.getAllByText("Production RAG Architecture Guide").length).toBeGreaterThan(0);
    });

    // Built-in seed document has read-only badge and NO delete button
    expect(screen.getAllByText("Protected seed").length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Delete Production RAG Architecture Guide" })
    ).not.toBeInTheDocument();

    // Custom uploaded document still supports delete confirmation flow
    const deleteButtons = screen.getAllByRole("button", { name: "Delete Team On-Call Notes" });
    fireEvent.click(deleteButtons[0]!);

    const confirmButtons = screen.getAllByRole("button", { name: "Confirm" });
    fireEvent.click(confirmButtons[0]!);

    await waitFor(() => {
      expect(api.deleteDocument).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000002");
      expect(screen.queryByText("Team On-Call Notes")).not.toBeInTheDocument();
    });
  });
});
