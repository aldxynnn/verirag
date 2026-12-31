"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronRight,
  CircleHelp,
  CircleCheck,
  CloudUpload,
  Download,
  FileDiff,
  Files,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Plus,
  ScanSearch,
  Search,
  ShieldCheck,
  Sun,
  TriangleAlert,
  X,
  CircleDashed,
  Trash2,
  CodeXml,
  UserRound,
  FolderLock,
  FileText,
} from "lucide-react";
import {
  who,
  fetchDocuments,
  fetchHealth,
  fetchJson,
  post,
  uploadDocument,
  deleteDocument,
  type Identity,
} from "@/lib/api";
import type { DocumentItem } from "@/lib/types";
import type { Reference } from "@/lib/reading";
import { useTheme } from "@/lib/theme";
import { Reader } from "./Reader";
import { Landscape } from "./Landscape";
import "./workspace.css";
import "./auditor.css";

type Mode = "scan" | "claim" | "compare";
type Tab = "dashboard" | "library" | "history";
type Panel =
  | Mode
  | "login"
  | "register"
  | "finding"
  | "reader"
  | "help"
  | "account"
  | "delete"
  | "monitor"
  | "developer";
type Finding = {
  id: string;
  kind: string;
  level: string;
  title: string;
  detail: string;
  refs: Reference[];
};
type Report = {
  id: string;
  ids: string[];
  created: string;
  count: number;
  mode: Mode;
  items: Finding[];
  auto: boolean;
  total: number;
  claim: string;
  ai: boolean;
  fallback?: boolean;
  error?: string;
};
type Status = "pending" | "accepted" | "dismissed";
type Review = { status: Status; note: string; time?: string };
type HistoryData = { reports: Report[]; reviews: Record<string, Review>; monitor: boolean };
const labels = {
  scan: "Audit dokumen",
  compare: "Bandingkan versi",
  claim: "Verifikasi klaim",
  login: "Masuk",
  register: "Buat akun",
  help: "Panduan singkat",
  finding: "Detail temuan",
  reader: "Pratinjau",
  account: "Akun saya",
  delete: "Hapus dokumen?",
  monitor: "Pemantauan otomatis",
  developer: "Alat teknis",
};
const method = (report: Report) =>
  report.ai
    ? "Gemini"
    : report.fallback
      ? "Pemeriksaan teks (Gemini tidak tersedia)"
      : "Pemeriksaan teks";
const statuses = { pending: "Perlu ditinjau", accepted: "Dikonfirmasi", dismissed: "Diabaikan" };
const tabs = { dashboard: "Ringkasan", library: "Dokumen", history: "Riwayat audit" };
const time = (s: string) =>
  new Date(s).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const reason = (e: unknown) =>
  e instanceof Error && !e.message.startsWith("HTTP") && !e.message.includes("fetch")
    ? e.message
    : "Permintaan gagal. Periksa koneksi dan coba lagi.";
const isSample = (d: DocumentItem) => d.is_builtin && d.filename.startsWith("audit-");
const defaultReview: Review = { status: "pending", note: "" };
function Badge({ kind }: { kind: string }) {
  const Color =
    kind === "Konflik" || kind === "Bertentangan" || kind === "Dihapus"
      ? TriangleAlert
      : kind === "Kedaluwarsa"
        ? CalendarClock
        : kind === "Didukung"
          ? CircleCheck
          : FileDiff;
  return (
    <span
      className={
        "a-icon " +
        (Color === TriangleAlert
          ? "coral"
          : Color === CalendarClock
            ? "ochre"
            : Color === CircleCheck
              ? "green"
              : "blue")
      }
    >
      <Color />
    </span>
  );
}
function EvidenceQuote({ quote, other }: { quote: string; other?: string }) {
  if (!other) return <blockquote>{quote}</blockquote>;
  const tokens = new Set(other.toLowerCase().split(/\s+/));
  return (
    <blockquote>
      {quote
        .split(/(\s+)/)
        .map((word, i) =>
          !word.trim() || tokens.has(word.toLowerCase()) ? word : <mark key={i}>{word}</mark>,
        )}
    </blockquote>
  );
}

export function Auditor() {
  const router = useRouter();
  const [user, setUser] = useState<Identity>();
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [current, setCurrent] = useState<Report>();
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [monitor, setMonitor] = useState(true);
  const [gemini, setGemini] = useState(false);
  const [ai, setAi] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mobile, setMobile] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [tab, setTab] = useState<Tab>("dashboard");
  const [filter, setFilter] = useState("Semua");
  const [term, setTerm] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [claim, setClaim] = useState("");
  const [item, setItem] = useState<Finding>();
  const [doc, setDoc] = useState<DocumentItem>();
  const [ref, setRef] = useState<Reference>();
  const [review, setReview] = useState<Review>(defaultReview);
  const [samples, setSamples] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const { theme, toggleTheme } = useTheme();
  const member = !!user?.name;
  const personal = docs.filter((d) => !d.is_builtin);
  const demo = docs.filter(isSample).sort((a, b) => a.filename.localeCompare(b.filename));
  const library = member && !samples ? personal : demo;
  const findings = current?.items ?? [];
  const pending = findings.filter(
    (f) => !reviews[f.id] || reviews[f.id]?.status === "pending",
  ).length;
  const categories = [...new Set(findings.map((f) => f.kind))];
  const match = (name: string) => name.toLowerCase().includes(term.trim().toLowerCase());
  const filtered = findings.filter(
    (f) =>
      (filter === "Semua" ||
        filter === f.kind ||
        (filter === "Perlu ditinjau" && (reviews[f.id]?.status ?? "pending") === "pending")) &&
      match([f.title, f.detail, ...f.refs.map((r) => r.title)].join(" ")),
  );
  const activeMode = panel === "claim" || panel === "compare" || panel === "scan";
  const names = (r: Report) =>
    r.ids.map((id) => docs.find((d) => d.id === id)?.title ?? "Dokumen dihapus");
  function resetView() {
    setTerm("");
    setFilter("Semua");
    setShowSearch(false);
  }
  function selectTab(next: Tab) {
    setTab(next);
    setMobile(false);
    resetView();
    setError("");
    setMessage("");
  }
  function open(p: Panel) {
    setPanel(p);
    setMobile(false);
    setError("");
    setMessage("");
    if (modal.current) modal.current.scrollTop = 0;
  }
  function close() {
    setPanel(undefined);
    setError("");
  }
  function audit(p: Mode) {
    const useSample = !member || samples;
    setSamples(useSample);
    setIds(p === "compare" ? [] : (useSample ? demo : personal).map((d) => d.id));
    setAi(false);
    setClaim("");
    open(p);
  }
  function preview(d: DocumentItem, r?: Reference) {
    setDoc(d);
    setRef(r);
    open("reader");
  }
  async function refresh() {
    const [list, h] = await Promise.all([fetchDocuments(), fetchJson<HistoryData>("/api/audit")]);
    setDocs(list.documents);
    setReports(h.reports);
    setCurrent(h.reports[0]);
    setReviews(h.reviews);
    setMonitor(h.monitor);
  }
  useEffect(() => {
    let live = true;
    const sync = (e: StorageEvent) => {
      if (e.key === "verirag-login") location.replace("/");
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", restore);
    (async () => {
      const person = await who();
      if (!live) return;
      setUser(person);
      const [data, health] = await Promise.all([fetchDocuments(), fetchHealth()]);
      if (!live) return;
      setGemini(health.provider === "gemini");
      setDocs(data.documents);
      if (person.name) {
        const h = await fetchJson<HistoryData>("/api/audit");
        if (!live) return;
        setReports(h.reports);
        setCurrent(h.reports[0]);
        setReviews(h.reviews);
        setMonitor(h.monitor);
      } else {
        setSamples(true);
        if (new URLSearchParams(location.search).has("login")) setPanel("login");
        const keys = data.documents
          .filter(isSample)
          .map((d) => d.id)
          .sort((a, b) =>
            data.documents
              .find((d) => d.id === a)!
              .filename.localeCompare(data.documents.find((d) => d.id === b)!.filename),
          );
        if (keys.length) {
          const result = await post<Report>("/api/audit/run", { mode: "scan", ids: keys });
          if (live) {
            setReports([result]);
            setCurrent(result);
          }
        }
      }
    })()
      .catch((e) => {
        if (live) setError(reason(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (panel) modal.current?.showModal();
    else modal.current?.close();
  }, [panel]);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }
  async function run(mode: Mode) {
    await act(async () => {
      const result = await post<Report>("/api/audit/run", { ids, mode, claim, ai });
      setReports((prev) => [result, ...prev.slice(0, 19)]);
      setCurrent(result);
      selectTab("dashboard");
      close();
      if (mode === "claim" && result.items[0]) detail(result.items[0]);
    });
  }
  async function authenticate(mode: "login" | "register" | "logout", data?: FormData) {
    await act(async () => {
      await post("/api/account/" + mode, data ? Object.fromEntries(data) : {});
      localStorage.setItem("verirag-login", Date.now().toString());
      location.replace("/");
    });
  }
  function detail(f: Finding) {
    setItem(f);
    setReview(reviews[f.id] ?? defaultReview);
    open("finding");
  }
  async function save() {
    if (!item) return;
    await act(async () => {
      const saved = member
        ? await post<Review>("/api/audit/review", {
            id: item.id,
            status: review.status,
            note: review.note,
          })
        : review;
      setReviews((prev) => ({ ...prev, [item.id]: saved }));
      close();
      setMessage(
        member ? "Tinjauan tersimpan." : "Tinjauan ini tersimpan selama halaman tetap terbuka.",
      );
    });
  }
  async function upload(files: File[]) {
    if (!member) {
      open("register");
      return;
    }
    if (!files.length) return;
    await act(async () => {
      const failed: string[] = [];
      for (const file of files) {
        if (file.size > 10485760 || !/[.](md|markdown|pdf)$/i.test(file.name)) {
          failed.push(file.name);
          continue;
        }
        try {
          await uploadDocument(file);
        } catch {
          failed.push(file.name);
        }
      }
      await refresh();
      setSamples(false);
      close();
      selectTab(monitor ? "dashboard" : "library");
      if (failed.length)
        setError(
          "Tidak dapat membaca " +
            failed.join(", ") +
            ". Gunakan PDF berisi teks atau Markdown hingga 10 MB.",
        );
      else
        setMessage(
          monitor
            ? "Pustaka diperbarui. Dokumen baru diperiksa otomatis."
            : "Unggahan selesai. Pilih Audit baru untuk memeriksa dokumen.",
        );
    });
  }
  const uploadButton = (
    <button
      className="a-solid"
      disabled={busy}
      onClick={() => (member ? file.current?.click() : open("register"))}
    >
      <CloudUpload />
      Unggah dokumen
    </button>
  );
  const accountButton = (
    <button
      className="a-login"
      title={member ? "Akun dan keluar" : "Masuk atau daftar"}
      onClick={() => open(member ? "account" : "login")}
    >
      {member ? <UserRound /> : <LogIn />}
      {user?.name ?? "Masuk"}
    </button>
  );
  const statCards = [
    {
      label: "Dokumen diperiksa",
      count: current?.ids.length ?? 0,
      icon: Files,
      tone: "blue",
      action: () => {
        setSamples(!member || !!current?.ids.every((id) => demo.some((d) => d.id === id)));
        selectTab("library");
      },
    },
    {
      label: "Total temuan",
      count: current?.total ?? 0,
      icon: ScanSearch,
      tone: "green",
      action: resetView,
    },
    {
      label: "Perlu ditinjau",
      count: pending,
      icon: CircleDashed,
      tone: "ochre",
      action: () => {
        resetView();
        setFilter("Perlu ditinjau");
      },
    },
    {
      label: "Dikonfirmasi",
      count: findings.filter((f) => reviews[f.id]?.status === "accepted").length,
      icon: CircleCheck,
      tone: "green",
      action: () => {
        resetView();
        setFilter("Dikonfirmasi");
      },
    },
  ];
  const rowList =
    filter === "Dikonfirmasi"
      ? findings.filter((f) => reviews[f.id]?.status === "accepted" && match(f.title))
      : filtered;
  return (
    <div className={"auditor" + (mobile ? " drawer-open" : "")}>
      <input
        hidden
        type="file"
        multiple
        accept=".md,.markdown,.pdf"
        ref={file}
        onChange={(e) => {
          void upload(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {mobile && (
        <button aria-label="Tutup menu" className="a-overlay" onClick={() => setMobile(false)} />
      )}
      <aside className="a-sidebar">
        <button className="a-logo" onClick={() => selectTab("dashboard")}>
          <svg width="34" height="32" viewBox="0 0 34 32" aria-hidden="true">
            <path fill="#a894ff" d="M0 3h10l9 17-4 9z" />
            <path fill="#6744ef" d="M14 29 27 3h7L21 29z" />
            <path fill="#7857f9" d="M14 3h9l-4.5 9z" />
          </svg>
          VeriRAG
        </button>
        <button className="side-audit" disabled={busy || loading} onClick={() => audit("scan")}>
          <Plus />
          Audit baru
        </button>
        <section aria-label="Navigasi">
          {(
            [
              ["dashboard", LayoutDashboard],
              ["library", Files],
              ["history", History],
            ] as const
          ).map(([k, Icon]) => (
            <button
              key={k}
              aria-current={tab === k ? "page" : undefined}
              onClick={() => selectTab(k)}
            >
              <Icon />
              {tabs[k]}
            </button>
          ))}
          <small>Alat pemeriksaan</small>
          <button onClick={() => audit("claim")}>
            <ShieldCheck />
            Verifikasi klaim
          </button>
          <button onClick={() => audit("compare")}>
            <FileDiff />
            Bandingkan versi
          </button>
          <button onClick={() => (member ? router.push("/chat") : open("login"))}>
            <MessageSquareText />
            Tanya dokumen
          </button>
        </section>
        <div className="a-bottom">
          <button className="a-monitor" onClick={() => open("monitor")}>
            <Activity />
            <span>
              Pemantauan
              <small>
                {member ? (monitor ? "Aktif saat unggah" : "Tidak aktif") : "Perlu akun"}
              </small>
            </span>
            <ChevronRight />
          </button>
          <button onClick={() => open(member ? "developer" : "login")}>
            <CodeXml />
            Alat teknis
          </button>
          <button onClick={() => open("help")}>
            <CircleHelp />
            Bantuan
          </button>
        </div>
      </aside>
      <div className="a-body">
        <header className="a-head">
          <button className="a-menu" aria-label="Menu" onClick={() => setMobile(true)}>
            <Menu />
          </button>
          <span className="a-bread">
            <FolderLock />
            {member ? "Ruang pribadi" : "Studi kasus"}
            <ChevronRight />
            <b>{tabs[tab]}</b>
          </span>
          <span className="grow" />
          <button onClick={toggleTheme} aria-label="Ganti tema">
            {theme === "light" ? <Moon /> : <Sun />}
          </button>
          {accountButton}
        </header>
        <div className="a-content">
          {busy && !panel && (
            <p role="status" className="a-flash">
              Memproses dokumen…
            </p>
          )}
          {error && !panel && (
            <p className="a-error" role="alert">
              {error} <button onClick={() => location.reload()}>Muat ulang</button>
            </p>
          )}
          {message && !panel && (
            <p className="a-flash" role="status">
              {message}
              <button aria-label="Tutup" onClick={() => setMessage("")}>
                <X />
              </button>
            </p>
          )}
          {tab === "dashboard" ? (
            <>
              <section className="a-hero">
                <Landscape />
                <div>
                  <small>
                    <ShieldCheck /> {member ? "Pemeriksaan dokumen" : "Studi kasus SDM"}
                  </small>
                  <h1>Audit dokumen</h1>
                  <p>
                    {member
                      ? "Temukan aturan yang bertentangan dan bandingkan kutipan sumbernya."
                      : "Cuti tahunan 12 atau 14 hari? Periksa dua kebijakan yang berbeda."}
                  </p>
                  <div className="a-actions">
                    <button
                      className="a-solid"
                      disabled={busy || loading}
                      onClick={() => audit("scan")}
                    >
                      <ScanSearch />
                      Mulai audit
                    </button>
                    <button className="a-outline" onClick={() => audit("claim")}>
                      <ShieldCheck />
                      Verifikasi klaim
                    </button>
                  </div>
                </div>
              </section>
              <div className="a-context">
                <span>
                  {member
                    ? current?.auto
                      ? "Audit otomatis"
                      : current
                        ? labels[current.mode]
                        : "Ruang pribadi"
                    : "Contoh audit"}
                  {current && current.ids.every((id) => demo.some((d) => d.id === id))
                    ? " · Kebijakan SDM"
                    : ""}
                </span>
                <small>
                  {loading
                    ? "Memeriksa…"
                    : current
                      ? method(current) + " · " + time(current.created)
                      : "Belum ada audit"}
                </small>
              </div>
              <div className="a-stats">
                {statCards.map(({ label, count, icon: Icon, tone, action }) => (
                  <button key={label} onClick={action}>
                    <span className={"a-icon " + tone}>
                      <Icon />
                    </span>
                    <span>
                      <small>{label}</small>
                      <strong>{loading ? "–" : count}</strong>
                    </span>
                  </button>
                ))}
              </div>
              <section className="a-card">
                <div className="a-section">
                  <h2>
                    {current?.mode === "claim"
                      ? "Hasil verifikasi"
                      : current?.mode === "compare"
                        ? "Perubahan versi"
                        : "Temuan audit"}
                  </h2>
                  <div className="grow" />
                  <button
                    onClick={() => {
                      setShowSearch(!showSearch);
                      setTerm("");
                    }}
                    aria-label="Cari temuan"
                  >
                    <Search />
                  </button>
                  <button
                    className="a-outline"
                    disabled={!current || !!current.error}
                    title="Pilih Simpan sebagai PDF di dialog cetak"
                    onClick={() => window.print()}
                  >
                    <Download />
                    Ekspor PDF
                  </button>
                </div>
                {showSearch && (
                  <input
                    className="a-search"
                    aria-label="Cari temuan"
                    placeholder="Cari temuan atau nama dokumen"
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                  />
                )}
                {current && (
                  <div className="a-tabs">
                    {[
                      "Semua",
                      ...categories,
                      ...(["Perlu ditinjau", "Dikonfirmasi"].includes(filter) ? [filter] : []),
                    ].map((k) => (
                      <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                        {k}
                        <span>
                          {k === "Semua"
                            ? findings.length
                            : categories.includes(k)
                              ? findings.filter((f) => f.kind === k).length
                              : rowList.length}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {current?.total !== undefined && current.total > findings.length && (
                  <p>
                    Menampilkan {findings.length} temuan pertama. Persempit pilihan untuk memeriksa
                    sisanya.
                  </p>
                )}
                {loading ? (
                  <div className="a-empty">Membaca sumber…</div>
                ) : current?.error ? (
                  <p role="alert" className="a-error">
                    {current.error}
                  </p>
                ) : !current ? (
                  <div className="a-empty">
                    <CloudUpload />
                    <h3>Mulai dengan dokumenmu</h3>
                    <p>
                      Unggah PDF atau Markdown untuk diperiksa. Kamu juga bisa mencoba audit dengan
                      contoh SDM.
                    </p>
                    {uploadButton}
                    <button
                      onClick={() => {
                        setSamples(true);
                        setAi(false);
                        setIds(demo.map((d) => d.id));
                        open("scan");
                      }}
                    >
                      Buka studi kasus <ArrowRight />
                    </button>
                  </div>
                ) : !rowList.length ? (
                  <div className="a-empty">
                    {findings.length
                      ? "Tidak ada temuan yang cocok."
                      : "Tidak ada perbedaan yang terdeteksi. Tetap periksa dokumen secara manual."}
                  </div>
                ) : (
                  <>
                    <div className="a-row a-th">
                      <span>Temuan</span>
                      <span>Jenis</span>
                      <span>Sumber</span>
                      <span>Status</span>
                      <span />
                    </div>
                    {rowList.map((f) => {
                      const status = reviews[f.id]?.status ?? "pending";
                      return (
                        <button key={f.id} className="a-row" onClick={() => detail(f)}>
                          <span className="a-subject">
                            <Badge kind={f.kind} />
                            <span>
                              <b>{f.title}</b>
                              <small>{f.detail}</small>
                            </span>
                          </span>
                          <span className={"a-kind " + (f.kind === "Konflik" ? "red" : "")}>
                            {f.kind}
                          </span>
                          <span className="a-source">
                            <Files />
                            {new Set(f.refs.map((r) => r.doc)).size} dokumen
                          </span>
                          <span className={"a-status " + status}>
                            <i />
                            {statuses[status]}
                          </span>
                          <ChevronRight />
                        </button>
                      );
                    })}
                  </>
                )}
              </section>
              {current && (
                <p className="a-caption">
                  {current.count} kalimat diperiksa. Hasil otomatis perlu ditinjau sebelum dijadikan
                  keputusan.
                </p>
              )}
              {!member && (
                <p className="a-caption">
                  Studi kasus ini menggunakan kebijakan SDM fiktif. Masuk untuk mengaudit dokumen
                  pribadi dan menyimpan tinjauan.
                </p>
              )}
            </>
          ) : tab === "library" ? (
            <>
              <div className="a-section">
                <h1>Dokumen</h1>
                <div className="grow" />
                {uploadButton}
              </div>
              <p>
                {samples
                  ? "Contoh fiktif yang dapat dibaca semua orang."
                  : "Hanya dokumen yang kamu unggah ke akun ini."}
              </p>
              <section className="a-card">
                <div className="a-tabs">
                  {member && (
                    <button aria-pressed={!samples} onClick={() => setSamples(false)}>
                      Pribadi ({personal.length})
                    </button>
                  )}
                  <button aria-pressed={samples} onClick={() => setSamples(true)}>
                    Contoh SDM ({demo.length})
                  </button>
                </div>
                <input
                  type="search"
                  className="a-search"
                  placeholder="Cari nama dokumen"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                />
                {library
                  .filter((d) => match(d.title + d.filename))
                  .map((d) => (
                    <div className="a-file" key={d.id}>
                      <button onClick={() => preview(d)}>
                        <FileText />
                        <span>
                          {d.title}
                          <small>
                            {d.filename} · {d.page_count}{" "}
                            {d.source_type === "pdf" ? "halaman" : "bagian"}
                          </small>
                        </span>
                      </button>
                      {!d.is_builtin && (
                        <button
                          aria-label="Hapus dokumen"
                          onClick={() => {
                            setDoc(d);
                            open("delete");
                          }}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </div>
                  ))}
                {!library.some((d) => match(d.title + d.filename)) && (
                  <div className="a-empty">Tidak ada dokumen.</div>
                )}
              </section>
            </>
          ) : (
            <>
              <h1>Riwayat audit</h1>
              <p>
                {member
                  ? "20 pemeriksaan terakhir yang tersimpan di akunmu."
                  : "Masuk untuk menyimpan riwayat audit."}
              </p>
              <section className="a-card">
                {reports.map((r) => (
                  <button
                    key={r.id}
                    className="a-file"
                    onClick={() => {
                      setCurrent(r);
                      setSamples(r.ids.every((id) => demo.some((d) => d.id === id)));
                      selectTab("dashboard");
                    }}
                  >
                    <History />
                    <span>
                      <b>
                        {r.auto ? "Audit otomatis" : labels[r.mode]} ·{" "}
                        {r.error ? "Tidak selesai" : r.total + " hasil"}
                      </b>
                      <small>
                        {time(r.created)} · {r.claim || names(r).join(", ")}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
                {!reports.length && <div className="a-empty">Belum ada audit.</div>}
              </section>
            </>
          )}
        </div>
      </div>

      <dialog
        className={"popup a-dialog" + (panel === "reader" ? " reader" : "")}
        ref={modal}
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else close();
        }}
      >
        {panel && panel !== "reader" && (
          <h2>
            {labels[panel]}
            <button disabled={busy} onClick={close} aria-label="Tutup">
              <X />
            </button>
          </h2>
        )}
        {error && (
          <p role="alert" className="a-error">
            {error}
          </p>
        )}
        {panel === "reader" && doc && (
          <>
            {ref && item && (
              <button className="a-back" onClick={() => open("finding")}>
                <ArrowLeft />
                Kembali ke temuan
              </button>
            )}
            <Reader doc={doc} source={ref} close={close} />
          </>
        )}
        {(panel === "login" || panel === "register") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void authenticate(panel, new FormData(e.currentTarget));
            }}
          >
            <p>
              Gunakan akun VeriRAG untuk dokumen, audit, dan obrolan pribadi. Tidak perlu akun
              Google.
            </p>
            <label>
              Nama pengguna
              <input
                type="text"
                name="name"
                minLength={3}
                maxLength={40}
                pattern="[a-zA-Z0-9_.\-]{3,40}"
                required
                autoComplete="username"
                placeholder="Minimal 3 karakter"
              />
            </label>
            <label>
              Kata sandi
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={128}
                required
                autoComplete={panel === "login" ? "current-password" : "new-password"}
                placeholder="Minimal 12 karakter"
              />
            </label>
            {panel === "register" && (
              <p>Simpan kata sandi di tempat aman. Akun ini tidak memiliki email pemulihan.</p>
            )}
            <button className="a-solid" disabled={busy}>
              {busy ? "Memproses…" : labels[panel]}
            </button>
            <button
              type="button"
              className="a-text"
              onClick={() => open(panel === "login" ? "register" : "login")}
            >
              {panel === "login" ? "Belum punya akun? Daftar" : "Sudah punya akun? Masuk"}
            </button>
          </form>
        )}
        {panel === "account" && (
          <>
            <h3>{user?.name}</h3>
            <p>
              Dokumen dan riwayat pribadi disimpan di server untuk akun ini. Keluar sebelum orang
              lain memakai browser yang sama.
            </p>
            <button className="a-solid" disabled={busy} onClick={() => void authenticate("logout")}>
              <LogOut />
              Keluar
            </button>
          </>
        )}
        {activeMode && (
          <>
            <p>
              {panel === "claim"
                ? "Periksa apakah pernyataan didukung atau dibantah sumber yang dipilih."
                : panel === "compare"
                  ? "Pilih versi lama terlebih dahulu, lalu versi baru. Perubahan diperiksa per kalimat."
                  : "Periksa perbedaan angka, larangan, dan tanggal kedaluwarsa yang tertulis di dokumen."}
            </p>
            {panel === "claim" && (
              <textarea
                maxLength={1000}
                aria-label="Klaim"
                placeholder="Contoh: Karyawan mendapat cuti tahunan 20 hari."
                value={claim}
                onChange={(e) => setClaim(e.target.value)}
              />
            )}
            <div className="a-tabs">
              {member && (
                <button
                  aria-pressed={!samples}
                  onClick={() => {
                    setSamples(false);
                    setIds([]);
                  }}
                >
                  Pribadi
                </button>
              )}
              <button
                aria-pressed={samples}
                onClick={() => {
                  setSamples(true);
                  setIds([]);
                }}
              >
                Contoh SDM
              </button>
              {panel !== "compare" && library.length > 0 && (
                <button
                  onClick={() =>
                    setIds(ids.length === library.length ? [] : library.map((d) => d.id))
                  }
                >
                  {ids.length === library.length ? "Kosongkan" : "Pilih semua"}
                </button>
              )}
            </div>
            <div className="a-options">
              {library.map((d) => (
                <label key={d.id}>
                  <input
                    type="checkbox"
                    checked={ids.includes(d.id)}
                    disabled={panel === "compare" && ids.length === 2 && !ids.includes(d.id)}
                    onChange={() =>
                      setIds(ids.includes(d.id) ? ids.filter((x) => x !== d.id) : [...ids, d.id])
                    }
                  />
                  {d.title}
                  {panel === "compare" && ids.includes(d.id) && (
                    <b>{ids[0] === d.id ? "Lama" : "Baru"}</b>
                  )}
                </label>
              ))}
              {!library.length && (
                <p>Belum ada dokumen. Unggah PDF atau Markdown berisi teks hingga 10 MB.</p>
              )}
            </div>
            {member && gemini && panel !== "compare" && (
              <label>
                <input type="checkbox" checked={ai} onChange={() => setAi(!ai)} /> Gunakan Gemini
                untuk menilai konteks. Google akan memproses teks dokumen yang dipilih. Jika Gemini
                tidak tersedia, audit dilanjutkan dengan pemeriksaan teks.
              </label>
            )}
            {!ai && (
              <p>
                Periksa kutipan sumber sebelum mengambil keputusan. Ketentuan yang berbeda bisa
                berlaku untuk kelompok yang berbeda.
              </p>
            )}
            <footer>
              {uploadButton}
              <button
                className="a-solid"
                disabled={
                  busy ||
                  !ids.length ||
                  (panel === "claim" && claim.trim().length < 3) ||
                  (panel === "compare" && ids.length !== 2)
                }
                onClick={() => void run(panel)}
              >
                {busy
                  ? "Memeriksa…"
                  : panel === "compare"
                    ? "Bandingkan"
                    : panel === "claim"
                      ? "Verifikasi"
                      : "Jalankan audit"}{" "}
                <ArrowRight />
              </button>
            </footer>
          </>
        )}
        {panel === "finding" && item && (
          <>
            <div className="a-subject">
              <Badge kind={item.kind} />
              <div>
                <small>
                  {item.kind} · Prioritas {item.level.toLowerCase()}
                </small>
                <h3>{item.title}</h3>
              </div>
            </div>
            {current?.fallback && (
              <p role="status">Gemini tidak tersedia. Hasil ini menggunakan pemeriksaan teks.</p>
            )}
            <p>{item.detail}</p>
            {item.refs.map((r, i) => {
              const document = docs.find((d) => d.id === r.doc);
              return (
                <button
                  className="a-evidence"
                  key={r.passage + i}
                  disabled={!document}
                  onClick={() => document && preview(document, r)}
                >
                  <small>
                    {current?.mode === "compare"
                      ? item.kind === "Ditambahkan" || i === 1
                        ? "Baru · "
                        : "Lama · "
                      : ""}
                    {r.title} ·{" "}
                    {document ? (document.source_type === "pdf" ? "Hal." : "Bag.") : "Dihapus"}{" "}
                    {r.page}
                    <ChevronRight />
                  </small>
                  <EvidenceQuote
                    quote={r.quote}
                    other={item.refs.length === 2 ? item.refs[1 - i]?.quote : undefined}
                  />
                </button>
              );
            })}
            <label>
              Keputusan peninjau
              <select
                value={review.status}
                onChange={(e) => setReview({ ...review, status: e.target.value as Status })}
              >
                {Object.entries(statuses).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              aria-label="Catatan"
              placeholder="Catatan atau tindak lanjut (opsional)"
              maxLength={1000}
              value={review.note}
              onChange={(e) => setReview({ ...review, note: e.target.value })}
            />
            {review.time && <small>Diperbarui {time(review.time)}</small>}
            <footer>
              <button className="a-solid" disabled={busy} onClick={() => void save()}>
                <Check />
                Simpan tinjauan
              </button>
            </footer>
          </>
        )}
        {panel === "monitor" && (
          <>
            <p>
              Setiap unggahan baru memicu pemeriksaan ulang seluruh dokumen pribadimu. Hasil masuk
              ke Riwayat audit. Pemantauan ini tidak memeriksa perubahan di luar VeriRAG.
            </p>
            {member ? (
              <button
                className="a-solid"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await post("/api/audit/monitor", { enabled: !monitor });
                    setMonitor(!monitor);
                    close();
                  })
                }
              >
                {monitor ? "Nonaktifkan" : "Aktifkan"} pemantauan
              </button>
            ) : (
              <button className="a-solid" onClick={() => open("register")}>
                Buat akun
              </button>
            )}
          </>
        )}
        {panel === "developer" && (
          <div className="dev-menu">
            <p>Telusuri cara sistem memilih sumber untuk setiap jawaban.</p>
            <a href="/developer">
              Analisis jawaban <ChevronRight />
            </a>
            <a href="/evals">
              Evaluasi <ChevronRight />
            </a>
            <a href="/documents">
              Indeks dokumen <ChevronRight />
            </a>
          </div>
        )}
        {panel === "help" && (
          <>
            <h3>Untuk siapa?</h3>
            <p>
              Tim SDM, pengelola kontrak, dan penulis SOP bisa memeriksa aturan yang berbeda sebelum
              dokumen diterbitkan.
            </p>
            <h3>Mulai dari bukti</h3>
            <p>
              Pilih Audit baru, pilih sumber, lalu klik temuan untuk membaca kutipan. Tandai hasil
              yang sudah dikonfirmasi atau abaikan perbedaan yang memang disengaja.
            </p>
            <h3>Apa yang diperiksa?</h3>
            <p>
              VeriRAG memeriksa perbedaan angka, pengecualian, dan masa berlaku. Bandingkan versi
              memeriksa kalimat yang ditambah, dihapus, atau diubah. Tidak semua perbedaan berarti
              konflik. PDF hasil pindai perlu diubah menjadi teks terlebih dahulu.
            </p>
            <h3>Siapa yang bisa melihat data?</h3>
            <p>
              Contoh tersedia untuk semua. Akun lain tidak memiliki akses melalui aplikasi ke
              unggahan, audit, dan obrolanmu. Pengelola server dapat mengakses penyimpanan. Keluar
              setelah menggunakan perangkat bersama.
            </p>
            <p>
              {gemini
                ? "Google memproses teks unggahan dan pertanyaan melalui Gemini."
                : "Pemeriksaan teks berlangsung di server VeriRAG."}
            </p>
          </>
        )}
        {panel === "delete" && doc && (
          <>
            <p>
              Hapus {doc.title} dari pustaka pribadi? Teks dan PDF asli akan dihapus. Kutipan di
              riwayat audit, obrolan, dan catatan teknis tetap tersimpan.
            </p>
            <button
              className="danger"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await deleteDocument(doc.id);
                  await refresh();
                  close();
                })
              }
            >
              Hapus permanen
            </button>
          </>
        )}
      </dialog>
      {current && (
        <div className="print-report">
          <h1>VeriRAG · {labels[current.mode]}</h1>
          <p>
            {time(current.created)} · {method(current)} · {member ? user.name : "Studi kasus"}
          </p>
          <p>{names(current).join(" · ")}</p>
          <p>
            {current.items.length} dari {current.total} temuan. Periksa bukti sebelum membuat
            keputusan.
          </p>
          {findings.map((f, i) => (
            <article key={f.id}>
              <h3>
                {i + 1}. {f.kind} — {f.title}
              </h3>
              <p>{f.detail}</p>
              {f.refs.map((r, j) => (
                <p key={j}>
                  {r.title} ({r.page}) · {r.quote}
                </p>
              ))}
              <b>{statuses[reviews[f.id]?.status ?? "pending"]}</b> {reviews[f.id]?.note}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
