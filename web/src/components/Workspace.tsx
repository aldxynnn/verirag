"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CodeXml,
  Copy,
  FileText,
  Files,
  Folder,
  FolderOpen,
  GitCompareArrows,
  Library,
  LoaderCircle,
  MessageCircle,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Plus,
  Search,
  Square,
  Sun,
  Trash2,
  X,
  ScanSearch,
  ScrollText,
  Upload,
  SquarePen,
  CheckCheck,
} from "lucide-react";
import {
  fetchJson,
  post,
  fetchDocuments,
  fetchHealth,
  uploadDocument,
  deleteDocument,
  fetchPassages,
  streamGroundedQuery,
} from "@/lib/api";
import type { DocumentItem } from "@/lib/types";
import { parseCitationSegments } from "@/lib/citations";
import {
  compare,
  highlights,
  type Reference,
  type Chat,
  type Folder as Collection,
  type Turn,
} from "@/lib/reading";
import { useTheme } from "@/lib/theme";
import { Landscape } from "./Landscape";
import { Reader } from "./Reader";
import "./workspace.css";

type Panel =
  | "library"
  | "sources"
  | "history"
  | "folder"
  | "reader"
  | "developer"
  | "help"
  | "summary"
  | "compare"
  | "delete"
  | "removeFolder";

const examples = [
  { name: "Kebijakan & prosedur", match: /policy|checklist|runbook|panduan-cuti/ },
  { name: "Proyek Loka", match: /-loka/ },
  { name: "Riset & teknologi", match: /architecture|evaluation|postmortem/ },
];
function label(d: DocumentItem) {
  return d.source_type === "pdf" ? "PDF" : "Markdown";
}
function createId() {
  return crypto.randomUUID();
}
function FileIcon({ doc }: { doc: DocumentItem }) {
  return (
    <span className={"doc-icon " + doc.source_type}>
      <FileText />
    </span>
  );
}
function Answer({ turn, open }: { turn: Turn; open: (r: Reference) => void }) {
  const [copied, setCopied] = useState(false);
  const segments = parseCitationSegments(turn.answer);
  return (
    <div className="turn">
      <p className="question">{turn.question}</p>
      <div className="reply">
        <span className="mini-brand">V</span>
        <div>
          <strong>VeriRAG</strong>
          {turn.comparison ? (
            <div className="compare-grid">
              {turn.refs.slice(0, 2).map((r) => (
                <strong key={r.doc}>{r.title}</strong>
              ))}
              {turn.refs.map((r, i) => (
                <button key={i} onClick={() => open(r)}>
                  <small>{r.title}</small>
                  {r.quote}
                  <b>{i + 1} ↗</b>
                </button>
              ))}
            </div>
          ) : turn.summary ? (
            <ul className="bullets">
              {turn.refs.map((r, i) => (
                <li key={i}>
                  {r.quote}{" "}
                  <button className="footnote" onClick={() => open(r)}>
                    {i + 1}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {segments.map((s, i) => {
                if (s.kind === "text") return <span key={i}>{s.value.replaceAll("**", "")}</span>;
                const index = turn.refs.findIndex((r) => r.key === s.citationKey);
                return !turn.refs[index] ? (
                  <span key={i}>{turn.note ? "[sumber tidak cocok]" : ""}</span>
                ) : (
                  <button
                    key={i}
                    className="footnote"
                    title={turn.refs[index]!.title}
                    onClick={() => open({ ...turn.refs[index]!, hint: segments[i - 1]?.value })}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </p>
          )}
          {turn.note && <small>{turn.note}</small>}
          {turn.refs.length > 0 && !turn.comparison && (
            <div className="references">
              {turn.refs.map((r, i) => (
                <button key={r.passage + i} onClick={() => open(r)}>
                  <b>{i + 1}</b>
                  <span>{r.title}</span> · {r.page}
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          )}
          {turn.answer && (
            <button
              className="copy"
              onClick={async () => {
                await navigator.clipboard.writeText(turn.answer);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? "Tersalin" : "Salin"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Workspace() {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [folders, setFolders] = useState<Collection[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const initialized = useRef(false);
  const writes = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [folder, setFolder] = useState("");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [active, setActive] = useState("");
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState("");
  const [doc, setDoc] = useState<DocumentItem>();
  const [source, setSource] = useState<Reference>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Turn>();
  const [notice, setNotice] = useState("");
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const group = folders.find((f) => f.id === folder);
  const scoped = docs.filter((d) => !group || group.docs.includes(d.id));
  const sources = scoped.filter((d) => !selection || selection.includes(d.id));
  const chat = chats.find((c) => c.id === active);
  const home = !chat && !pending;
  const title = group?.name ?? "Semua dokumen";
  const matches = (value: string) => value.toLowerCase().includes(search.toLowerCase().trim());

  useEffect(() => {
    let live = true;

    Promise.all([
      fetchDocuments(),
      fetchHealth(),
      fetchJson<{ chats?: Chat[]; folders?: Collection[] }>("/api/account/workspace"),
    ])
      .then(([data, health, saved]) => {
        if (!live) return;
        const mine = data.documents.filter((d) => !d.is_builtin);
        if (mine.length) setSelection(mine.map((d) => d.id));
        setDocs([...data.documents].sort((a, b) => b.created_at.localeCompare(a.created_at)));
        setOffline(health.provider !== "gemini");
        try {
          setChats(saved?.chats ?? []);
          setFolders(
            saved?.folders ??
              examples
                .map((ex, i) => ({
                  id: "sample-" + i,
                  name: ex.name,
                  docs: data.documents.filter((d) => ex.match.test(d.filename)).map((d) => d.id),
                }))
                .filter((f) => f.docs.length),
          );
        } catch {
          setNotice("Penyimpanan browser tidak tersedia.");
        }
        setReady(true);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    if (!initialized.current) {
      initialized.current = true;
      return;
    }
    writes.current = writes.current
      .then(async () => {
        await post("/api/account/workspace", { chats, folders });
      })
      .catch(() => setNotice("Gagal menyimpan riwayat. Periksa koneksi."));
  }, [ready, chats, folders]);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  useEffect(() => {
    if (!home) bottom.current?.scrollIntoView({ block: "end" });
  }, [chat, pending, home]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  function show(next: Panel) {
    setMobile(false);
    setSearch("");
    setChecked([]);
    setPanel(next);
    if (next === "sources") setChecked(sources.map((d) => d.id));
  }
  function start(id = folder) {
    if (busy) return;
    setFolder(id);
    setSelection(null);
    setActive("");
    setQuery("");
    setPanel(null);
    setMobile(false);
  }
  function resume(c: Chat) {
    if (busy) return;
    start(c.folder);
    setActive(c.id);
    setSelection(c.sources);
  }
  function preview(item: DocumentItem, r?: Reference) {
    setDoc(item);
    setSource(r);
    show("reader");
  }
  function openRef(r: Reference) {
    const item = docs.find((d) => d.id === r.doc);
    if (item) preview(item, r);
    else setNotice("Dokumen sumber sudah tidak tersedia.");
  }
  function edit(f?: Collection) {
    show("folder");
    setEditing(f?.id ?? "");
    setName(f?.name ?? "");
    setChecked(f?.docs.filter((id) => docs.some((d) => d.id === id)) ?? []);
  }
  function saveFolder() {
    if (!name.trim()) return;
    const next = { id: editing || createId(), name: name.trim(), docs: checked };
    setFolders(editing ? folders.map((f) => (f.id === editing ? next : f)) : [...folders, next]);
    start(next.id);
  }
  function toggle(id: string) {
    setChecked((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]));
  }
  function choose(item: DocumentItem) {
    start(group?.docs.includes(item.id) ? folder : "");
    setSelection([item.id]);
    input.current?.focus();
  }
  async function ingest(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setPanel(null);
    const added: DocumentItem[] = [];
    const failed: string[] = [];

    for (const file of files) {
      try {
        if (!/\.(pdf|md|markdown)$/i.test(file.name) || file.size > 10485760) {
          failed.push(file.name + " (PDF/Markdown, maks. 10 MB)");
          continue;
        }
        const { document: d } = await uploadDocument(file);
        added.push(d);
      } catch {
        failed.push(file.name);
      }
    }
    if (added.length) {
      const ids = [...new Set(added.map((d) => d.id))];
      setDocs((prev) => [...new Map([...added, ...prev].map((d) => [d.id, d])).values()]);
      setFolders((prev) =>
        prev.map((f) => (f.id === folder ? { ...f, docs: [...new Set([...f.docs, ...ids])] } : f)),
      );
      setSelection(ids);
    }
    setNotice(
      failed.length
        ? "Gagal mengunggah " + failed.join(", ")
        : "Dokumen siap ditanya. Sumber diperbarui.",
    );
    setBusy(false);
  }
  async function removeDoc(item: DocumentItem) {
    setBusy(true);
    try {
      await deleteDocument(item.id);

      setDocs(docs.filter((d) => d.id !== item.id));
      setFolders(folders.map((f) => ({ ...f, docs: f.docs.filter((id) => id !== item.id) })));
      show("library");
    } catch {
      setNotice("Dokumen gagal dihapus. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }
  async function run(mode: "ask" | "summary" | "compare" = "ask", items = sources) {
    const prompt = query.trim();
    if (busy) return;
    if (items.length > 500) {
      setNotice("Pilih maksimal 500 dokumen.");
      return;
    }
    if (!items.length) {
      show("sources");
      return;
    }
    if (mode === "ask" && prompt.length < 2) {
      input.current?.focus();
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    if (mode === "ask" && /^(rangkum|ringkas|buat(kan)? (ringkasan|rangkuman))\b/i.test(prompt)) {
      if (items.length !== 1) {
        show("summary");
        return;
      }
      mode = "summary";
    }
    if (mode === "ask" && /^(bandingkan|bandingkanlah)\b/i.test(prompt)) {
      if (items.length !== 2) {
        show("compare");
        return;
      }
      mode = "compare";
    }
    const turn: Turn = {
      question:
        mode === "ask"
          ? prompt
          : (mode === "summary" ? "Rangkum " : "Bandingkan ") +
            items.map((d) => d.title).join(" dan "),
      answer: "",
      refs: [],
    };
    const sameScope = items.every((d) => scoped.some((s) => s.id === d.id));
    const ids = items.map((d) => d.id);
    if (!sameScope) setFolder("");
    setPanel(null);
    setSelection(ids);
    setBusy(true);
    setQuery("");
    setPending({ ...turn });
    try {
      if (mode === "ask") {
        let chunks: Reference[] = [];
        let finished = false;
        const last = chat?.turns.at(-1);
        const follow =
          last &&
          /\b(itu|tersebut|tadi|that|those|it)\b/i.test(prompt) &&
          chat?.sources.join() === ids.join();
        const question = follow
          ? (prompt + "\nTopik sebelumnya: " + last.question.slice(0, 240)).slice(0, 2000)
          : prompt;
        await streamGroundedQuery(
          {
            query: question,
            document_ids: ids,
            model_tier: "standard",
            retrieval_mode: "hybrid_rrf",
            top_k: 5,
            rerank: true,
          },
          {
            onRetrieval: (data) => {
              if (data.chunks.some((c) => !c.document_id || !ids.includes(c.document_id)))
                throw new Error("Unexpected source");
              chunks = data.chunks.map((c) => ({
                doc: c.document_id ?? "",
                page: c.page,
                title: c.title,
                passage: c.chunk_id,
                quote: c.snippet,
                key: c.citation_key.toLowerCase(),
              }));
            },
            onToken: (delta) => {
              turn.answer += delta;
              setPending({ ...turn });
            },
            onCitations: (meta) => {
              if (meta.refused) {
                turn.answer = meta.injection_detected
                  ? "Permintaan ini diblokir. Coba tanyakan isi dokumen."
                  : "Saya belum menemukan bukti yang cukup. Coba gunakan kata kunci yang ada di dokumen atau pilih sumber lain.";
                return;
              }
              const parts = parseCitationSegments(turn.answer);
              turn.refs = meta.valid_citations.flatMap((k) => {
                const ref = chunks.find((r) => r.key === k.toLowerCase());
                const index = parts.findIndex((s) => s.citationKey === k.toLowerCase());
                const hint = parts[index - 1]?.value;
                return ref ? [{ ...ref, hint }] : [];
              });
              if (!meta.citation_check_passed)
                turn.note = "Sebagian sumber belum terverifikasi. Periksa dokumen asli.";
            },
            onDone: () => {
              finished = true;
            },
          },
          controller.signal,
        );
        if (!finished || !turn.answer) throw new Error();
      } else {
        const batches = await Promise.all(
          items.map(async (d) =>
            highlights(d, await fetchPassages(d.id), mode === "compare" ? 60 : 4, prompt),
          ),
        );
        const pairs = mode === "compare" ? compare(batches[0]!, batches[1]!, prompt) : [];
        turn.comparison = pairs.length > 0;
        turn.summary = !turn.comparison;
        turn.refs = turn.comparison
          ? pairs
          : batches.flatMap((rows) => rows.slice(0, mode === "compare" ? 2 : 4));
        turn.answer = turn.refs.map((r) => r.title + " · " + r.page + " — " + r.quote).join("\n\n");
        turn.note = turn.comparison
          ? "Petikan dipasangkan berdasarkan kata yang sama. Klik untuk memeriksa sumber."
          : mode === "compare"
            ? "Tidak ada topik yang cukup mirip. Berikut petikan utama tiap dokumen."
            : "Petikan utama dari teks asli, dipilih otomatis.";
      }
      if (controller.signal.aborted) return;
      const entry = {
        id: chat?.id ?? createId(),
        folder: sameScope ? folder : "",
        sources: ids,
        turns: [...(chat?.turns ?? []), turn],
      };
      setChats((prev) => [entry, ...prev.filter((c) => c.id !== entry.id)]);
      setActive(entry.id);
    } catch {
      if (!controller.signal.aborted)
        setNotice("Jawaban belum tersedia. Periksa koneksi dan coba lagi.");
      setQuery(prompt);
    } finally {
      setBusy(false);
      setPending(undefined);
      abort.current = null;
    }
  }

  const list = panel === "folder" || panel === "library" ? docs : scoped;
  const shown = list.filter((d) => matches(d.title + " " + d.filename));
  const titles = {
    library: "Pustaka dokumen",
    sources: "Pilih sumber",
    history: "Riwayat obrolan",
    folder: editing ? "Edit ruang kerja" : "Ruang kerja baru",
    summary: "Rangkum dokumen",
    compare: "Bandingkan dua dokumen",
    developer: "Developer",
    help: "Cara menggunakan VeriRAG",
    delete: "Hapus dokumen?",
    removeFolder: "Hapus ruang kerja?",
    reader: "Sumber",
  };
  const threadList = chats.filter((c) => !folder || c.folder === folder);
  const close = () => setPanel(null);
  const picker = (
    <div className="pick-list">
      {shown.map((d) => (
        <div className="pick-row" key={d.id}>
          {panel === "library" || panel === "summary" ? (
            <button
              className="pick-title"
              onClick={() => (panel === "library" ? preview(d) : void run("summary", [d]))}
            >
              <FileIcon doc={d} />
              <span>
                {d.title}
                <small>
                  {label(d)} · {d.page_count} {d.source_type === "pdf" ? "halaman" : "bagian"}
                </small>
              </span>
            </button>
          ) : (
            <label className="pick-title">
              <input
                type="checkbox"
                checked={checked.includes(d.id)}
                disabled={panel === "compare" && checked.length === 2 && !checked.includes(d.id)}
                onChange={() => toggle(d.id)}
              />
              <FileIcon doc={d} />
              {d.title}
            </label>
          )}
          {panel === "library" && (
            <>
              <button
                title="Rangkum"
                aria-label={"Rangkum " + d.title}
                onClick={() => void run("summary", [d])}
              >
                <ScrollText />
              </button>
              <button
                title="Tanya dokumen"
                aria-label={"Tanya " + d.title}
                onClick={() => choose(d)}
              >
                <MessageCircle />
              </button>
              {!d.is_builtin && (
                <button
                  title="Hapus"
                  aria-label={"Hapus " + d.title}
                  onClick={() => {
                    setDoc(d);
                    show("delete");
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </>
          )}
        </div>
      ))}
      {!shown.length && <p>{search ? "Dokumen tidak ditemukan." : "Belum ada dokumen."}</p>}
    </div>
  );
  const composer = (
    <div className="ask-wrap">
      <form
        className="ask-box"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void ingest(Array.from(e.dataTransfer.files));
        }}
      >
        <textarea
          ref={input}
          maxLength={2000}
          aria-label="Pertanyaan"
          placeholder={home ? "Tanyakan sesuatu tentang dokumenmu…" : "Ajukan pertanyaan lanjutan…"}
          value={query}
          disabled={busy}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void run();
            }
          }}
        />
        <div>
          <button
            className="clip"
            type="button"
            disabled={busy}
            aria-label="Unggah dokumen"
            title="Unggah PDF atau Markdown"
            onClick={() => upload.current?.click()}
          >
            <Paperclip />
          </button>
          <button
            className="source-pill"
            type="button"
            disabled={busy}
            onClick={() => show("sources")}
          >
            <Files />
            <span>{sources.length === 1 ? sources[0]!.title : sources.length + " sumber"}</span>
            <ChevronDown />
          </button>
          {busy ? (
            <button
              className="send"
              type="button"
              disabled={!pending}
              onClick={() => abort.current?.abort()}
              aria-label="Hentikan"
            >
              {pending ? <Square /> : <LoaderCircle className="animate-spin" />}
            </button>
          ) : (
            <button
              className="send"
              aria-label="Kirim pertanyaan"
              disabled={!ready || !sources.length || query.trim().length < 2}
            >
              <ArrowUp />
            </button>
          )}
        </div>
      </form>
      {!home && <small>Periksa kutipan sebelum menggunakan jawaban.</small>}
    </div>
  );
  return (
    <div className={"studio" + (collapsed ? " compact" : "") + (mobile ? " open" : "")}>
      <input
        hidden
        ref={upload}
        type="file"
        accept=".pdf,.md,.markdown"
        multiple
        onChange={(e) => {
          void ingest(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {mobile && (
        <button className="veil" aria-label="Tutup menu" onClick={() => setMobile(false)} />
      )}
      <aside className="rail">
        <div className="rail-logo">
          <Link href="/" title="Pusat audit">
            <svg width="34" height="32" viewBox="0 0 34 32" aria-hidden="true">
              <path fill="#a894ff" d="M0 3h10l9 17-4 9z" />
              <path fill="#6744ef" d="M14 29 27 3h7L21 29z" />
              <path fill="#7857f9" d="M14 3h9l-4.5 9z" />
            </svg>
            VeriRAG
          </Link>
          <button className="mobile-only" onClick={() => setMobile(false)} aria-label="Tutup">
            <X />
          </button>
        </div>
        <button
          className="new-chat"
          disabled={busy}
          onClick={() => {
            start();
            input.current?.focus();
          }}
        >
          <SquarePen />
          Obrolan baru
        </button>
        <button disabled={busy} onClick={() => show("history")}>
          <Search />
          Cari obrolan
        </button>
        <button disabled={busy} onClick={() => show("library")}>
          <Library />
          Pustaka dokumen<span>{docs.length}</span>
        </button>
        <div className="rail-scroll">
          <div className="rail-label">
            Ruang kerja
            <button
              title="Buat ruang kerja"
              aria-label="Buat ruang kerja"
              disabled={busy || !ready}
              onClick={() => edit()}
            >
              <Plus />
            </button>
          </div>
          <button className={!folder ? "selected" : ""} disabled={busy} onClick={() => start("")}>
            <Files />
            Semua dokumen
          </button>
          {folders.map((f, i) => (
            <div className={"folder-line" + (folder === f.id ? " selected" : "")} key={f.id}>
              <button disabled={busy} onClick={() => start(f.id)}>
                <Folder
                  color={["#dc9042", "#369b91", "#8065ed", "#4686d3"][i % 4]}
                  fill="currentColor"
                  style={{ color: ["#dc904220", "#369b9120", "#8065ed20", "#4686d320"][i % 4] }}
                />
                <span>{f.name}</span>
              </button>
              <button aria-label={"Edit " + f.name} disabled={busy} onClick={() => edit(f)}>
                <MoreHorizontal />
              </button>
            </div>
          ))}
          <div className="rail-label">Obrolan terbaru</div>
          {!threadList.length && <p>Obrolanmu akan muncul di sini.</p>}
          {threadList.slice(0, 12).map((c) => (
            <button
              disabled={busy}
              className={active === c.id ? "selected" : ""}
              key={c.id}
              onClick={() => resume(c)}
            >
              <MessageCircle />
              <span className="truncate">{c.turns[0]!.question}</span>
            </button>
          ))}
        </div>
        <div className="rail-bottom">
          <Link href="/" className="p-3">
            <CheckCheck />
            Pusat audit
          </Link>
          <button onClick={() => show("developer")}>
            <CodeXml />
            Developer
            <ChevronRight />
          </button>
          <button onClick={() => show("help")}>
            <CircleHelp />
            Panduan
          </button>
        </div>
      </aside>
      <section className="desk">
        <header className="desk-top">
          <button
            aria-label="Menu"
            onClick={() =>
              matchMedia("(max-width: 820px)").matches
                ? setMobile(!mobile)
                : setCollapsed(!collapsed)
            }
          >
            <PanelLeft />
          </button>
          <span className="crumb">{title}</span>
          <div className="space" />
          <button
            className="upload-top"
            disabled={!ready || busy}
            onClick={() => upload.current?.click()}
          >
            <Upload />
            Unggah<span>dokumen</span>
          </button>
          {offline && (
            <button className="local" onClick={() => show("help")}>
              <i className="online" />
              Mode lokal
            </button>
          )}
          <button aria-label="Ganti tema" onClick={toggleTheme}>
            {theme === "dark" ? <Sun /> : <Moon />}
          </button>
        </header>
        <div className="desk-scroll">
          {error ? (
            <div className="connection">
              Koneksi ke pustaka terputus.{" "}
              <button onClick={() => location.reload()}>Coba lagi</button>
            </div>
          ) : home ? (
            <div className="welcome">
              <Landscape />
              <h1>{ready && !scoped.length ? "Mulai dengan dokumenmu" : "Tanya dokumenmu"}</h1>
              <p>
                {ready && !scoped.length
                  ? "Unggah PDF atau Markdown untuk mulai bertanya."
                  : "Temukan jawaban, rangkum, dan bandingkan dokumen dengan kutipan sumber."}
              </p>
              {composer}
              {scoped.length > 0 ? (
                <div className="quick">
                  <button disabled={busy} onClick={() => show("summary")}>
                    <ScrollText />
                    Rangkum dokumen
                  </button>
                  {scoped.length > 1 && (
                    <button disabled={busy} onClick={() => show("compare")}>
                      <GitCompareArrows />
                      Bandingkan
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (query.trim()) {
                        input.current?.focus();
                        return;
                      }
                      setQuery(
                        sources.some((d) => d.doc_slug === "panduan-cuti")
                          ? "Berapa jatah cuti tahunan?"
                          : sources.some((d) => d.doc_slug === "notulen-loka")
                            ? "Kapan peluncuran aplikasi Loka?"
                            : sources.some((d) => d.doc_slug === "deployment-slo-checklist")
                              ? "Apa penyebab ERR_RATE_4291?"
                              : sources.some((d) => d.doc_slug === "rencana-loka")
                                ? "Berapa target pengguna Loka?"
                                : sources.some(
                                      (d) => d.doc_slug === "llm-evaluation-release-gate-standard",
                                    )
                                  ? "What are the release gates?"
                                  : "Apa isi bagian " + (sources[0]?.title ?? "dokumen ini") + "?",
                      );
                      input.current?.focus();
                    }}
                  >
                    <ScanSearch />
                    Contoh pertanyaan
                  </button>
                </div>
              ) : (
                ready && (
                  <div className="quick">
                    <button onClick={() => upload.current?.click()}>
                      <Upload />
                      Unggah dokumen
                    </button>
                    {group && (
                      <button onClick={() => edit(group)}>
                        <FolderOpen />
                        Pilih dari pustaka
                      </button>
                    )}
                  </div>
                )
              )}
              {scoped.length > 0 && (
                <div className="recents">
                  <div>
                    <h2>Dokumen terbaru</h2>
                    <button onClick={() => (group ? show("sources") : show("library"))}>
                      Lihat semua <ChevronRight />
                    </button>
                  </div>
                  <div className="doc-grid">
                    {scoped.slice(0, 3).map((d) => (
                      <button key={d.id} onClick={() => preview(d)}>
                        <FileIcon doc={d} />
                        <ArrowUpRight />
                        <strong>{d.title}</strong>
                        <small>
                          {label(d)} · {d.page_count}{" "}
                          {d.source_type === "pdf" ? "halaman" : "bagian"}
                        </small>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="conversation">
              {chat?.turns.map((t, i) => (
                <Answer key={i} turn={t} open={openRef} />
              ))}
              {pending && (
                <Answer
                  turn={pending.answer ? pending : { ...pending, answer: "Membaca dokumen…" }}
                  open={openRef}
                />
              )}
              <div ref={bottom} />
            </div>
          )}
        </div>
        {!home && composer}
      </section>

      {notice && !panel && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      {busy && !pending && (
        <div className="toast" role="status">
          Memproses dokumen…
        </div>
      )}
      <dialog
        className={"popup" + (panel === "reader" ? " reader" : "")}
        ref={dialog}
        onCancel={close}
        onClick={(e) => {
          if (e.target === dialog.current) {
            const r = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX < r.left ||
              e.clientX > r.right ||
              e.clientY < r.top ||
              e.clientY > r.bottom
            )
              close();
          }
        }}
      >
        {panel && panel !== "reader" && (
          <h2>
            {titles[panel]}
            <button aria-label="Tutup" onClick={close}>
              <X />
            </button>
          </h2>
        )}
        {notice && <p role="status">{notice}</p>}
        {panel === "reader" && doc && (
          <Reader
            doc={doc}
            source={source}
            close={close}
            ask={() => choose(doc)}
            summarize={() => void run("summary", [doc])}
          />
        )}
        {panel === "developer" && (
          <div className="dev-menu">
            <p>Alat teknis menggunakan seluruh pustaka.</p>
            <Link href="/developer">
              <CodeXml />
              Workbench · Trace & JSON
              <ArrowUpRight />
            </Link>
            <Link href="/evals">
              <CheckCheck />
              Evaluasi model
              <ArrowUpRight />
            </Link>
            <Link href="/documents">
              <Library />
              Indeks dokumen
              <ArrowUpRight />
            </Link>
          </div>
        )}
        {panel === "help" && (
          <>
            <h3>1. Kumpulkan bahan bacaan</h3>
            <p>
              Gunakan ikon klip untuk mengunggah PDF berisi teks atau Markdown hingga 10 MB per
              file. Buat ruang kerja untuk memisahkan bahan riset, SOP, atau laporan proyek.
            </p>
            <h3>2. Pilih sumber dan ajukan pertanyaan</h3>
            <p>
              Gunakan tombol sumber untuk membatasi pencarian. Di mode lokal, jawaban mengambil
              kutipan asli. Gunakan istilah dari dokumen, misalnya ERR_RATE_4291. Mode Gemini
              memerlukan konfigurasi server.
            </p>
            <h3>3. Periksa jawaban</h3>
            <p>
              Klik nomor kutipan untuk melihat petikan dan halaman asalnya. Ringkasan dan
              perbandingan memilih kalimat penting dari setiap dokumen.
            </p>
            <h3>Penyimpanan</h3>
            <p>
              Dokumen pribadi, obrolan, dan catatan permintaan tersimpan di server untuk akunmu.
              Contoh bawaan dapat dibaca semua orang. Menghapus obrolan tidak menghapus catatan
              teknis.
            </p>
          </>
        )}
        {panel === "history" && (
          <>
            <input
              type="search"
              value={search}
              placeholder="Cari pertanyaan atau jawaban"
              onChange={(e) => setSearch(e.target.value)}
            />
            {!chats.some((c) => c.turns.some((t) => matches(t.question + " " + t.answer))) && (
              <p>Belum ada obrolan yang cocok.</p>
            )}
            {chats
              .filter((c) => c.turns.some((t) => matches(t.question + " " + t.answer)))
              .map((c) => (
                <div key={c.id} className="pick-row">
                  <button className="pick-title" onClick={() => resume(c)}>
                    {c.turns[0]!.question}
                  </button>
                  <button
                    aria-label="Hapus obrolan"
                    onClick={() => {
                      if (confirm("Hapus obrolan dari akun ini?")) {
                        setChats(chats.filter((v) => v.id !== c.id));
                        if (active === c.id) start();
                      }
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
          </>
        )}
        {panel === "delete" && doc && (
          <>
            <p>
              {doc.title} akan dihapus dari pustaka akunmu dan semua ruang kerja. Kutipan lama di
              riwayat tetap tersimpan.
            </p>
            <button className="danger" onClick={() => void removeDoc(doc)}>
              Hapus permanen
            </button>
          </>
        )}
        {panel === "removeFolder" && (
          <>
            <p>Dokumen dan obrolan tetap tersedia di pustaka dan pencarian.</p>
            <button
              className="danger"
              onClick={() => {
                setFolders(folders.filter((f) => f.id !== editing));
                setChats(chats.map((c) => (c.folder === editing ? { ...c, folder: "" } : c)));
                start("");
              }}
            >
              Hapus ruang kerja
            </button>
          </>
        )}
        {panel === "folder" && (
          <>
            <input
              placeholder="Nama ruang kerja"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
            <p>Pilih dokumen dari pustaka untuk ruang kerja ini.</p>
          </>
        )}
        {panel === "sources" && <p>Pencarian hanya menggunakan dokumen yang dicentang.</p>}
        {panel === "summary" && <p>Pilih satu sumber untuk melihat petikan utamanya.</p>}
        {panel === "compare" && (
          <p>
            Pilih dua sumber untuk membandingkan petikan utama.
            {query.trim() ? " Fokus: " + query : ""}
          </p>
        )}
        {(panel === "library" || panel === "sources") && (
          <button className="drop" onClick={() => upload.current?.click()}>
            <Upload />
            Unggah PDF atau Markdown · maks. 10 MB
          </button>
        )}
        {panel && ["library", "summary", "compare", "sources", "folder"].includes(panel) && (
          <>
            <input
              type="search"
              placeholder="Cari dokumen"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {(panel === "sources" || panel === "folder") && (
              <button
                className="toggle-list"
                onClick={() =>
                  setChecked(checked.length === list.length ? [] : list.map((d) => d.id))
                }
              >
                {checked.length === list.length ? "Hapus pilihan" : "Pilih semua"}
              </button>
            )}
            {picker}
          </>
        )}
        {panel === "folder" && (
          <footer>
            {editing && (
              <button className="danger" onClick={() => show("removeFolder")}>
                <Trash2 />
                Hapus
              </button>
            )}
            <button className="primary" disabled={!name.trim()} onClick={saveFolder}>
              Simpan ruang kerja
            </button>
          </footer>
        )}
        {panel === "sources" && (
          <footer>
            <button
              className="primary"
              disabled={!checked.length}
              onClick={() => {
                setSelection(checked.length === scoped.length ? null : checked);
                close();
              }}
            >
              Gunakan {checked.length} sumber
            </button>
          </footer>
        )}
        {panel === "compare" && (
          <footer>
            <button
              className="primary"
              disabled={checked.length !== 2}
              onClick={() =>
                void run(
                  "compare",
                  scoped.filter((d) => checked.includes(d.id)),
                )
              }
            >
              Bandingkan
            </button>
          </footer>
        )}
      </dialog>
    </div>
  );
}
