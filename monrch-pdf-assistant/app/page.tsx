"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  File,
  FileText,
  Filter,
  Menu,
  Paperclip,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";

type DocumentRecord = {
  id: string;
  name: string;
  type: "PDF" | "DOCX" | "TXT";
  pages: number;
  size: number;
  text: string;
  selected: boolean;
  createdAt?: string;
};

type Source = {
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  excerpt: string;
  score: number;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
};

const sampleDocuments: DocumentRecord[] = [
  {
    id: "q3-report",
    name: "Q3 Performance Report.pdf",
    type: "PDF",
    pages: 42,
    size: 2480000,
    selected: true,
    text:
      "Q3 Performance Report. Page 8. Total revenue increased 18% year over year to $152 million in Q3, driven primarily by Enterprise expansion and improved retention across key accounts. Enterprise annual recurring revenue grew 26%, while net revenue retention improved to 118%. Page 14. Gross margin declined by 210 basis points as the company increased go-to-market hiring and accelerated product development. Operating costs were concentrated in North America and the new analytics product line. Page 22. EMEA pipeline remains soft due to macro uncertainty and elongated sales cycles, particularly in the United Kingdom and Germany. Management expects enterprise retention to remain the strongest near-term growth lever.",
  },
  {
    id: "customer-research",
    name: "Customer Research.docx",
    type: "DOCX",
    pages: 38,
    size: 1160000,
    selected: true,
    text:
      "Customer Research. Page 4. Enterprise customers value faster onboarding, consolidated reporting, and direct integrations with their existing data stack. Page 12. The most common source of churn was a lack of executive visibility during the first 60 days. Page 19. Customers who adopted collaborative workspaces retained at a rate 14 points higher than single-user accounts.",
  },
  {
    id: "board-notes",
    name: "Board Notes.txt",
    type: "TXT",
    pages: 21,
    size: 87000,
    selected: true,
    text:
      "Board Notes. Page 3. The board recommended protecting investment in the analytics roadmap while slowing nonessential hiring. Page 10. Leadership should watch EMEA conversion, gross margin, and onboarding time as the three leading indicators for Q4. Page 17. The finance committee approved a measured expansion plan contingent on retention staying above 115%.",
  },
  {
    id: "pricing-analysis",
    name: "Pricing Analysis.pdf",
    type: "PDF",
    pages: 25,
    size: 1940000,
    selected: false,
    text:
      "Pricing Analysis. Page 6. Enterprise customers showed limited sensitivity to a 7% list-price increase when the plan included implementation support. Page 18. Smaller teams preferred usage-based pricing and shorter commitments.",
  },
];

const suggestedQuestions = [
  "What changed in Q3?",
  "Which risks should we watch?",
  "What do customers value most?",
];

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function tokenize(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9$%]+/g, " ")
    .split(/\s+/)
    .filter((token) => (token.length > 2 || /\d/.test(token)) && !STOP_WORDS.has(token));
}

const STOP_WORDS = new Set([
  "the", "and", "that", "this", "with", "from", "were", "have", "what", "which",
  "when", "where", "your", "about", "into", "their", "than", "they", "will", "page",
]);

function splitIntoChunks(document: DocumentRecord) {
  const pageParts = document.text.split(/(?=Page\s+\d+[\.:])/i);
  return pageParts.flatMap((part, partIndex) => {
    const pageMatch = part.match(/Page\s+(\d+)/i);
    const page = pageMatch ? Number(pageMatch[1]) : Math.max(1, partIndex + 1);
    const sentences = part.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [part];
    const chunks: { text: string; page: number }[] = [];
    let current = "";
    for (const sentence of sentences) {
      if ((current + sentence).length > 720 && current) {
        chunks.push({ text: current.trim(), page });
        current = `${current.slice(-120)} ${sentence}`;
      } else {
        current += ` ${sentence}`;
      }
    }
    if (current.trim()) chunks.push({ text: current.trim(), page });
    return chunks;
  });
}

function retrieve(query: string, documents: DocumentRecord[]): Source[] {
  const queryTokens = tokenize(query);
  const chunks = documents.filter((doc) => doc.selected).flatMap((doc) =>
    splitIntoChunks(doc).map((chunk, index) => ({
      ...chunk,
      id: `${doc.id}-${index}`,
      documentId: doc.id,
      documentName: doc.name,
    }))
  );
  if (!chunks.length) return [];

  const documentFrequency = new Map<string, number>();
  for (const token of queryTokens) {
    documentFrequency.set(
      token,
      chunks.filter((chunk) => tokenize(chunk.text).includes(token)).length
    );
  }

  return chunks
    .map((chunk) => {
      const tokens = tokenize(chunk.text);
      const score = queryTokens.reduce((total, token) => {
        const occurrences = tokens.filter((candidate) => candidate === token).length;
        const idf = Math.log((chunks.length + 1) / ((documentFrequency.get(token) ?? 0) + 1)) + 1;
        return total + occurrences * idf;
      }, 0);
      return {
        id: chunk.id,
        documentId: chunk.documentId,
        documentName: chunk.documentName,
        page: chunk.page,
        excerpt: chunk.text.replace(/^.*?Page\s+\d+[\.:]\s*/i, "").trim(),
        score,
      };
    })
    .filter((source) => source.score > 0 && source.excerpt.length > 45)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}

function synthesizeAnswer(query: string, sources: Source[]) {
  if (!sources.length) {
    return "I couldn’t find a grounded answer in the selected documents. Try rephrasing the question, selecting another file, or uploading a document with the relevant details.";
  }
  const terms = new Set(tokenize(query));
  const candidateSentences = sources.flatMap((source, sourceIndex) =>
    (source.excerpt.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [source.excerpt]).map((sentence) => ({
      sentence: sentence.trim(),
      sourceIndex,
      score: tokenize(sentence).filter((token) => terms.has(token)).length,
    }))
  );
  const chosen = candidateSentences
    .filter((item) => item.sentence.length > 42)
    .sort((a, b) => b.score - a.score)
    .filter((item, index, all) => all.findIndex((other) => other.sentence === item.sentence) === index)
    .slice(0, 3);
  return chosen
    .map((item) => `${item.sentence} [${item.sourceIndex + 1}]`)
    .join("\n\n");
}

async function extractDocument(file: globalThis.File): Promise<Omit<DocumentRecord, "id" | "selected">> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "txt" || file.type === "text/plain") {
    const text = await file.text();
    return { name: file.name, type: "TXT", pages: Math.max(1, Math.ceil(text.length / 2800)), size: file.size, text };
  }
  if (extension === "docx") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    const text = result.value.trim();
    return { name: file.name, type: "DOCX", pages: Math.max(1, Math.ceil(text.length / 2800)), size: file.size, text };
  }
  if (extension === "pdf" || file.type === "application/pdf") {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url
    ).toString();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: string[] = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pages.push(`Page ${index}. ${text}`);
    }
    return { name: file.name, type: "PDF", pages: pdf.numPages, size: file.size, text: pages.join("\n") };
  }
  throw new Error("Monrch currently supports PDF, DOCX, and TXT files.");
}

function formatBytes(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1000000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1000000).toFixed(1)} MB`;
}

function documentType(name: string): DocumentRecord["type"] {
  const extension = name.split(".").pop()?.toUpperCase();
  return extension === "DOCX" || extension === "TXT" ? extension : "PDF";
}

export default function Home() {
  const [documents, setDocuments] = useState<DocumentRecord[]>(sampleDocuments);
  const [messages, setMessages] = useState<Message[]>([]);
  const [query, setQuery] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [activeSource, setActiveSource] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [mobilePanel, setMobilePanel] = useState<"documents" | "sources" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const conversationEnd = useRef<HTMLDivElement>(null);

  const selectedDocuments = useMemo(() => documents.filter((doc) => doc.selected), [documents]);
  const totalPages = useMemo(() => documents.reduce((sum, doc) => sum + doc.pages, 0), [documents]);

  useEffect(() => {
    fetch("/api/documents")
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((payload: { documents?: Array<Omit<DocumentRecord, "selected" | "type">> }) => {
        if (!payload.documents?.length) return;
        const persisted = payload.documents.map((doc) => ({
          ...doc,
          type: documentType(doc.name),
          selected: true,
        }));
        setDocuments((current) => [...persisted, ...current]);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    conversationEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleFiles(files: FileList | globalThis.File[]) {
    const incoming = Array.from(files);
    if (!incoming.length) return;
    setUploading(true);
    setNotice(`Reading ${incoming.length} ${incoming.length === 1 ? "document" : "documents"}…`);
    for (const file of incoming) {
      try {
        const parsed = await extractDocument(file);
        const record: DocumentRecord = {
          ...parsed,
          id: makeId(),
          selected: true,
        };
        setDocuments((current) => [record, ...current]);
        const formData = new FormData();
        formData.append("file", file);
        formData.append("id", record.id);
        formData.append("text", record.text);
        formData.append("pages", String(record.pages));
        fetch("/api/documents", { method: "POST", body: formData }).catch(() => undefined);
        setNotice(`${file.name} is indexed and ready.`);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : `Couldn’t read ${file.name}.`);
      }
    }
    setUploading(false);
    window.setTimeout(() => setNotice(""), 3500);
  }

  function submitQuestion(event?: FormEvent, override?: string) {
    event?.preventDefault();
    const question = (override ?? query).trim();
    if (!question) return;
    if (!selectedDocuments.length) {
      setNotice("Select at least one document first.");
      return;
    }
    const ranked = retrieve(question, documents);
    const response = synthesizeAnswer(question, ranked);
    setMessages((current) => [
      ...current,
      { id: makeId(), role: "user", content: question },
      { id: makeId(), role: "assistant", content: response, sources: ranked },
    ]);
    setSources(ranked);
    setQuery("");
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    handleFiles(event.dataTransfer.files);
  }

  function toggleDocument(id: string) {
    setDocuments((current) =>
      current.map((doc) => (doc.id === id ? { ...doc, selected: !doc.selected } : doc))
    );
  }

  async function removeDocument(id: string) {
    setDocuments((current) => current.filter((doc) => doc.id !== id));
    setSources((current) => current.filter((source) => source.documentId !== id));
    fetch(`/api/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span>Monrch</span>
        </div>
        <nav aria-label="Primary navigation">
          <button className="nav-link active">Workspace</button>
          <button className="nav-link">Library</button>
          <button className="nav-link">Settings</button>
        </nav>
        <div className="project-title">
          <span>Research workspace</span>
          <strong>{selectedDocuments.length ? `${selectedDocuments.length} documents selected` : "No documents selected"}</strong>
        </div>
        <div className="header-actions">
          <button className="search-button" aria-label="Search"><Search size={18} /></button>
          <div className="avatar">HV</div>
        </div>
        <button className="mobile-menu" onClick={() => setMobilePanel("documents")} aria-label="Open documents">
          <Menu size={21} />
        </button>
      </header>

      <div className="workspace-grid">
        <aside className={`documents-panel ${mobilePanel === "documents" ? "mobile-open" : ""}`}>
          <div className="panel-heading">
            <div>
              <p>Knowledge base</p>
              <h2>Documents</h2>
            </div>
            <button className="mobile-close" onClick={() => setMobilePanel(null)} aria-label="Close documents"><X /></button>
          </div>

          <button className="upload-button" onClick={() => fileInput.current?.click()} disabled={uploading}>
            {uploading ? <Sparkles size={18} className="spin" /> : <Plus size={19} />}
            {uploading ? "Indexing…" : "Upload documents"}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.docx,.txt,application/pdf,text/plain"
            multiple
            hidden
            onChange={(event: ChangeEvent<HTMLInputElement>) => event.target.files && handleFiles(event.target.files)}
          />

          <div className="dropzone" onDrop={onDrop} onDragOver={(event) => event.preventDefault()} onClick={() => fileInput.current?.click()}>
            <Upload size={22} />
            <strong>Drop files to begin</strong>
            <span>PDF, DOCX, TXT · up to 10 MB</span>
          </div>

          <div className="document-list">
            {documents.map((doc) => (
              <article className={`document-row ${doc.selected ? "selected" : ""}`} key={doc.id}>
                <button className="document-main" onClick={() => toggleDocument(doc.id)} aria-label={`${doc.selected ? "Deselect" : "Select"} ${doc.name}`}>
                  <span className={`file-icon ${doc.type.toLowerCase()}`}>
                    <FileText size={19} />
                    <small>{doc.type}</small>
                  </span>
                  <span className="document-copy">
                    <strong>{doc.name}</strong>
                    <small>{doc.pages} pages · {formatBytes(doc.size)}</small>
                  </span>
                  <span className={`selection ${doc.selected ? "checked" : ""}`}>
                    {doc.selected && <Check size={14} strokeWidth={3} />}
                  </span>
                </button>
                {!sampleDocuments.some((sample) => sample.id === doc.id) && (
                  <button className="delete-document" onClick={() => removeDocument(doc.id)} aria-label={`Delete ${doc.name}`}><Trash2 size={15} /></button>
                )}
              </article>
            ))}
          </div>
          <footer className="panel-footer">{documents.length} documents · {totalPages} pages</footer>
        </aside>

        <section className="conversation-panel">
          <div className="conversation-inner">
            <div className="conversation-kicker"><Sparkles size={15} /> Ask your documents</div>
            <h1>{messages.length ? "Keep exploring." : "What do you want to know?"}</h1>
            <p className="conversation-subtitle">
              Answers stay grounded in your selected files, with the supporting passage attached.
            </p>

            <div className="conversation">
              {!messages.length && (
                <div className="empty-state">
                  <div className="empty-rule" />
                  <p>Start with a question or use one of these prompts.</p>
                  <div className="suggestions">
                    {suggestedQuestions.map((suggestion, index) => (
                      <button key={suggestion} onClick={() => submitQuestion(undefined, suggestion)}>
                        <span>0{index + 1}</span>
                        {suggestion}
                        <ArrowRight size={17} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((message) => (
                <article className={`message ${message.role}`} key={message.id}>
                  <div className="message-label">
                    {message.role === "user" ? <span className="you-avatar">You</span> : <span className="margin-avatar">M</span>}
                    <strong>{message.role === "user" ? "You" : "Monrch"}</strong>
                  </div>
                  <div className="message-content">
                    {message.content.split("\n\n").map((paragraph) => {
                      const citationMatch = paragraph.match(/\[(\d+)\]$/);
                      const citationNumber = citationMatch ? Number(citationMatch[1]) : null;
                      const clean = paragraph.replace(/\s*\[\d+\]$/, "");
                      const source = citationNumber && message.sources ? message.sources[citationNumber - 1] : null;
                      return (
                        <p key={paragraph}>
                          {clean}
                          {source && (
                            <button
                              className="inline-citation"
                              onClick={() => {
                                setActiveSource(source.id);
                                setMobilePanel("sources");
                              }}
                            >
                              {citationNumber} · p. {source.page}
                            </button>
                          )}
                        </p>
                      );
                    })}
                  </div>
                </article>
              ))}
              <div ref={conversationEnd} />
            </div>
          </div>

          <form className="composer" onSubmit={submitQuestion}>
            <textarea
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submitQuestion();
                }
              }}
              placeholder={`Ask across ${selectedDocuments.length || "your"} selected documents…`}
              aria-label="Ask a question about your documents"
            />
            <div className="composer-footer">
              <div>
                <button type="button" className="attach-button" onClick={() => fileInput.current?.click()} aria-label="Attach document"><Paperclip size={18} /></button>
                <button type="button" className="selected-files">
                  <BookOpen size={16} />
                  {selectedDocuments.length} selected
                  <ChevronDown size={14} />
                </button>
              </div>
              <button className="send-button" type="submit" disabled={!query.trim()} aria-label="Send question">
                <Send size={18} />
              </button>
            </div>
          </form>

          <button className="mobile-sources-button" onClick={() => setMobilePanel("sources")}>
            Sources {sources.length ? `(${sources.length})` : ""}<ArrowRight size={16} />
          </button>
        </section>

        <aside className={`sources-panel ${mobilePanel === "sources" ? "mobile-open" : ""}`}>
          <div className="panel-heading sources-heading">
            <div>
              <p>Evidence</p>
              <h2>Sources</h2>
            </div>
            <button className="filter-button" aria-label="Filter sources"><Filter size={18} /></button>
            <button className="mobile-close" onClick={() => setMobilePanel(null)} aria-label="Close sources"><X /></button>
          </div>

          {sources.length ? (
            <>
              <div className="grounding-meter">
                <span>Grounded in {sources.length} passages</span>
                <div><i style={{ width: `${Math.min(100, 58 + sources.length * 9)}%` }} /></div>
              </div>
              <div className="source-list">
                {sources.map((source, index) => (
                  <article
                    key={source.id}
                    className={`source-card ${activeSource === source.id ? "active" : ""}`}
                    onClick={() => setActiveSource(source.id)}
                  >
                    <div className="source-meta">
                      <span className="source-number">0{index + 1}</span>
                      <span className="source-file"><File size={15} /> {source.documentName}</span>
                      <button>Page {source.page}</button>
                    </div>
                    <p>{source.excerpt}</p>
                    <div className="source-score"><span style={{ width: `${Math.min(96, 54 + source.score * 6)}%` }} /></div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <div className="sources-empty">
              <div className="sources-illustration"><FileText /><Search /></div>
              <h3>Your evidence appears here.</h3>
              <p>Ask a question and Monrch will surface the passages that support its answer.</p>
            </div>
          )}
        </aside>
      </div>

      {mobilePanel && <button className="mobile-backdrop" onClick={() => setMobilePanel(null)} aria-label="Close panel" />}
      {notice && <div className="toast"><Check size={16} />{notice}</div>}
    </main>
  );
}
