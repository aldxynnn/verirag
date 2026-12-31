"use client";
import { useState, useEffect, useRef, useMemo } from "react";
import { get } from "idb-keyval";
import { ArrowLeft, ArrowRight, MessageCircle, ScrollText, X } from "lucide-react";
import type { DocumentItem } from "@/lib/types";
import { API_BASE_URL, fetchPassages, type Passage } from "@/lib/api";
import { citedPassage, highlights, type Reference } from "@/lib/reading";

function PdfPage({ doc, page, quote }: { doc: DocumentItem; page: number; quote: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("Memuat PDF…");
  useEffect(() => {
    let closed = false;
    let dispose: (() => void) | undefined;
    async function render() {
      const pdf = await import("pdfjs-dist");
      pdf.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      const data = doc.is_builtin
        ? await fetch(API_BASE_URL + "/api/documents/" + doc.id + "/sample-pdf").then((r) =>
            r.arrayBuffer(),
          )
        : await get<ArrayBuffer>("pdf:" + doc.content_hash);
      if (closed) return;
      if (!data) {
        setStatus("PDF asli tidak tersimpan di browser ini. Teks terindeks tersedia di bawah.");
        return;
      }
      const task = pdf.getDocument({ data });
      dispose = () => {
        void task.destroy();
      };
      const file = await task.promise;
      const sheet = await file.getPage(page);
      const viewport = sheet.getViewport({ scale: 1400 / sheet.getViewport({ scale: 1 }).width });
      const node = canvas.current;
      if (closed || !node) return;
      node.width = viewport.width;
      node.height = viewport.height;
      await sheet.render({ canvas: node, viewport }).promise;
      const content = await sheet.getTextContent();
      if (closed) return;
      const ctx = node.getContext("2d")!;
      ctx.fillStyle = "rgba(255,195,0,.31)";
      const clean = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]/gu, "");
      const target = clean(quote);
      let text = "";
      const runs = content.items.flatMap((item) => {
        if (!("str" in item)) return [];
        const start = text.length;
        text += clean(item.str);
        return [{ start, end: text.length, item }];
      });
      const at = text.indexOf(target);
      for (const { start, end, item } of runs) {
        if (!target || at < 0 || start >= at + target.length || end <= at || start === end)
          continue;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const h = item.height * viewport.scale;
        ctx.fillRect(x, y - h, item.width * viewport.scale, h * 1.25);
      }
      setStatus("");
    }
    render().catch(() => {
      if (!closed) setStatus("PDF tidak dapat ditampilkan. Baca teks di bawah.");
    });
    return () => {
      closed = true;
      dispose?.();
    };
  }, [doc, page, quote]);
  return (
    <>
      {status && <p>{status}</p>}
      <canvas className="sheet" hidden={!!status} ref={canvas} />
    </>
  );
}

export function Reader({
  doc,
  source,
  close,
  ask,
  summarize,
}: {
  doc: DocumentItem;
  source?: Reference;
  close: () => void;
  ask: () => void;
  summarize: () => void;
}) {
  const [page, setPage] = useState(source?.page ?? 1);
  const [passages, setPassages] = useState<Passage[]>([]);
  const [failure, setFailure] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    let active = true;
    fetchPassages(doc.id)
      .then((p) => {
        if (active) setPassages(p);
      })
      .catch(() => setFailure(true));
    return () => {
      active = false;
    };
  }, [doc.id]);
  const visible = passages.filter((p) =>
    search ? p.text.toLowerCase().includes(search.toLowerCase()) : p.page === page,
  );
  const summary = useMemo(
    () => (source ? [] : highlights(doc, passages, 3)),
    [source, doc, passages],
  );
  const exact = source && citedPassage(source, passages);
  const selected = passages.find((p) => p.id === exact?.passage);
  const quote = exact?.page === page ? exact.quote : "";
  const pdf = doc.source_type === "pdf";
  return (
    <>
      <h2>
        Pratinjau sumber
        <button onClick={close} aria-label="Tutup">
          <X />
        </button>
      </h2>
      <h3>{doc.title}</h3>
      <div className="reader-actions">
        <button onClick={ask}>
          <MessageCircle />
          Tanya dokumen
        </button>
        <button onClick={summarize}>
          <ScrollText />
          Rangkum
        </button>
      </div>
      <input
        type="search"
        placeholder="Cari dalam dokumen"
        aria-label="Cari dalam dokumen"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!search && (
        <div className="pages">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Sebelumnya">
            <ArrowLeft />
          </button>
          {pdf ? "Halaman" : "Bagian"} {page} / {doc.page_count}
          <button
            aria-label="Berikutnya"
            disabled={page >= doc.page_count}
            onClick={() => setPage(page + 1)}
          >
            <ArrowRight />
          </button>
        </div>
      )}
      <div className="reading" key={page}>
        {!source && !search && passages.length > 0 && (
          <details className="auto-summary">
            <summary>Ringkasan otomatis</summary>
            {summary.map((r, i) => (
              <button key={i} onClick={() => setPage(r.page)}>
                {r.quote} ↗
              </button>
            ))}
          </details>
        )}
        {quote && !search && (
          <blockquote>
            <strong>Petikan sumber</strong>
            <p>{quote}</p>
          </blockquote>
        )}
        {pdf && !search && <PdfPage key={page} doc={doc} page={page} quote={quote} />}
        {failure
          ? "Dokumen tidak dapat dibuka."
          : !passages.length
            ? "Memuat teks…"
            : !visible.length
              ? "Tidak ada teks yang cocok."
              : visible.map((p) => {
                  const target = search || (selected?.id === p.id ? quote : "");
                  const i = target ? p.text.toLowerCase().indexOf(target.toLowerCase()) : -1;
                  return (
                    <article key={p.id}>
                      {search && (
                        <button
                          onClick={() => {
                            setSearch("");
                            setPage(p.page);
                          }}
                        >
                          {pdf ? "Halaman" : "Bagian"} {p.page} ↗
                        </button>
                      )}
                      <strong>{p.section}</strong>
                      <p>
                        {i < 0 ? (
                          p.text
                        ) : (
                          <>
                            {p.text.slice(0, i)}
                            <mark>{p.text.slice(i, i + target.length)}</mark>
                            {p.text.slice(i + target.length)}
                          </>
                        )}
                      </p>
                    </article>
                  );
                })}
      </div>
    </>
  );
}
