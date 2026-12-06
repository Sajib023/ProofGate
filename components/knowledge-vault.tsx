"use client";

import { useState } from "react";
import {
  BookmarkCheck,
  Database,
  FilePlus2,
  FileText,
  Hash,
  Layers,
  Loader2,
  Trash2,
  Upload,
} from "lucide-react";
import { WorkspaceNavBar } from "@/components/status-pill";
import type {
  DocCategory,
  DocChunkRow,
  KnowledgeDocWithStats,
  WorkspaceRow,
} from "@/lib/types";

export function KnowledgeVaultView({
  workspace,
  initialDocs,
  initialChunks,
  unresolvedCount,
  embedConfigured,
}: {
  workspace: WorkspaceRow;
  initialDocs: KnowledgeDocWithStats[];
  initialChunks: Omit<DocChunkRow, "embedding">[];
  unresolvedCount: number;
  embedConfigured: boolean;
}) {
  const [docs, setDocs] = useState<KnowledgeDocWithStats[]>(initialDocs);
  const [chunks, setChunks] =
    useState<Omit<DocChunkRow, "embedding">[]>(initialChunks);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(
    initialDocs[0]?.id ?? null
  );

  // Upload / Paste State
  const [title, setTitle] = useState<string>("");
  const [category, setCategory] = useState<DocCategory>("security_policy");
  const [rawMarkdown, setRawMarkdown] = useState<string>("");
  const [ingesting, setIngesting] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedDoc =
    docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null;
  const selectedDocChunks = selectedDoc
    ? chunks.filter((c) => c.doc_id === selectedDoc.id)
    : [];

  const handleFileRead = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setTitle(file.name);
    setRawMarkdown(text);
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (!title.trim() || rawMarkdown.trim().length < 15) {
      setError("Provide a document filename/title and Markdown content.");
      return;
    }

    setIngesting(true);
    try {
      const res = await fetch("/api/knowledge/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace_id: workspace.id,
          title: title.trim(),
          category,
          raw_markdown: rawMarkdown.trim(),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        doc?: KnowledgeDocWithStats;
        chunk_count?: number;
        embedded_chunk_count?: number;
      };

      if (!res.ok || !data.doc) {
        throw new Error(data.error || "Document ingestion failed.");
      }

      // Refresh page cleanly so chunk inspector reflects latest DB rows
      setFeedback(
        `Ingested ${data.doc.title} into ${data.chunk_count ?? 0} deterministic heading-aware chunks (0 LLM tokens).`
      );
      setTitle("");
      setRawMarkdown("");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ingestion failed.");
    } finally {
      setIngesting(false);
    }
  };

  const handleDelete = async (docId: string) => {
    setDeletingId(docId);
    setError(null);
    try {
      const res = await fetch(
        `/api/knowledge/ingest?workspaceId=${encodeURIComponent(
          workspace.id
        )}&docId=${encodeURIComponent(docId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || "Delete failed.");
      }
      setDocs((prev) => prev.filter((d) => d.id !== docId));
      setChunks((prev) => prev.filter((c) => c.doc_id !== docId));
      if (selectedDocId === docId) {
        setSelectedDocId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete document.");
    } finally {
      setDeletingId(null);
    }
  };

  const totalChunksCount = docs.reduce((s, d) => s + d.chunk_count, 0);
  const totalEmbeddedCount = docs.reduce(
    (s, d) => s + d.embedded_chunk_count,
    0
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#09090B] text-zinc-100">
      <WorkspaceNavBar
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        isDemo={workspace.is_demo}
        activeTab="knowledge"
        docCount={docs.length}
        unresolvedCount={unresolvedCount}
      />

      {/* Subheader Telemetry */}
      <div className="border-b border-[#27272A] bg-[#111114] px-4 py-3">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-semibold text-zinc-100">
              Internal Policy &amp; Architecture Knowledge Vault
            </h1>
            <p className="text-xs text-zinc-400">
              Stage 1 deterministic Markdown chunking (target 180–280 words, capped &lt;350 words for{" "}
              <code className="text-zinc-300">gte-small</code>) · Zero LLM tokens spent during ingestion.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-zinc-300">
              Docs: {docs.length}
            </span>
            <span className="rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-zinc-300">
              Chunks: {totalChunksCount}
            </span>
            <span
              className={`rounded border px-2.5 py-1 ${
                totalEmbeddedCount > 0
                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  : "border-[#06B6D4]/35 bg-[#06B6D4]/10 text-[#06B6D4]"
              }`}
            >
              Index Mode:{" "}
              {totalEmbeddedCount > 0
                ? `Hybrid gte-small (384d) + FTS (${totalEmbeddedCount}/${totalChunksCount})`
                : embedConfigured
                  ? "gte-small Ready"
                  : "Deterministic FTS + pg_trgm"}
            </span>
          </div>
        </div>
      </div>

      <div className="mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 gap-6 p-5 lg:grid-cols-12">
        {/* Left Column: Document List & Upload Form (5 cols) */}
        <div className="space-y-5 lg:col-span-5">
          {/* Document List */}
          <div className="rounded-lg border border-[#27272A] bg-[#111114]">
            <div className="flex items-center justify-between border-b border-[#27272A] px-4 py-3">
              <span className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-200">
                Indexed Policy Documents ({docs.length})
              </span>
            </div>

            <div className="divide-y divide-[#27272A]">
              {docs.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  No internal documents uploaded yet.
                </div>
              ) : (
                docs.map((doc) => {
                  const isPromotedNotes = doc.title.includes(
                    "founder-verified-policy-notes"
                  );
                  const active = selectedDoc?.id === doc.id;

                  return (
                    <div
                      key={doc.id}
                      onClick={() => setSelectedDocId(doc.id)}
                      className={`flex cursor-pointer items-start justify-between gap-3 p-3.5 transition ${
                        active ? "bg-[#16161A]" : "hover:bg-[#16161A]/50"
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                          <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                            {doc.title}
                          </span>
                          {isPromotedNotes && (
                            <span className="inline-flex items-center gap-1 rounded border border-[#06B6D4]/40 bg-[#06B6D4]/12 px-1.5 py-0.5 font-mono text-[10px] text-[#06B6D4]">
                              <BookmarkCheck className="h-2.5 w-2.5" />
                              PROMOTED POLICY NOTES
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-zinc-400">
                          <span className="rounded bg-zinc-900 px-1.5 py-0.5">
                            {doc.category}
                          </span>
                          <span>{doc.chunk_count} chunks</span>
                          <span>~{doc.total_tokens_estimate} tok</span>
                          <span>
                            {doc.embedded_chunk_count > 0
                              ? "gte-small + fts"
                              : "fts + trgm"}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(doc.id);
                        }}
                        disabled={deletingId === doc.id}
                        title="Delete document and chunks"
                        className="rounded p-1 text-zinc-500 transition hover:bg-[#F43F5E]/15 hover:text-[#F43F5E]"
                      >
                        {deletingId === doc.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Upload / Add Policy Document Form */}
          <form
            onSubmit={handleIngest}
            className="space-y-3 rounded-lg border border-[#27272A] bg-[#111114] p-4"
          >
            <div className="flex items-center gap-2 border-b border-[#27272A] pb-2.5">
              <FilePlus2 className="h-4 w-4 text-[#10B981]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                Ingest Markdown / TXT Security Doc
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block font-mono text-[11px] text-zinc-400">
                  Document Title / Filename
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="05-disaster-recovery.md"
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-[#10B981] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] text-zinc-400">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as DocCategory)}
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-[#10B981] focus:outline-none"
                >
                  <option value="security_policy">security_policy</option>
                  <option value="architecture">architecture</option>
                  <option value="privacy">privacy</option>
                  <option value="subprocessors">subprocessors</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-mono text-[11px] text-zinc-400">
                Load from local .md / .txt file (optional)
              </label>
              <input
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                onChange={(e) => handleFileRead(e.target.files?.[0] ?? null)}
                className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-400 file:mr-2 file:rounded file:border-0 file:bg-[#27272A] file:px-2 file:py-1 file:text-xs file:text-zinc-200"
              />
            </div>

            <div>
              <label className="block font-mono text-[11px] text-zinc-400">
                Markdown Content
              </label>
              <textarea
                rows={7}
                value={rawMarkdown}
                onChange={(e) => setRawMarkdown(e.target.value)}
                placeholder="# Disaster Recovery Policy&#10;&#10;## 1. Recovery Objectives&#10;Production RPO is 15 minutes and RTO is 2 hours..."
                className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] p-2.5 font-mono text-xs leading-relaxed text-zinc-200 focus:border-[#10B981] focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F43F5E]">
                {error}
              </div>
            )}
            {feedback && (
              <div className="rounded border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-2 text-xs text-[#10B981]">
                {feedback}
              </div>
            )}

            <button
              type="submit"
              disabled={ingesting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-[#10B981] px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-[#10B981]/90 disabled:opacity-50"
            >
              {ingesting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Chunk &amp; Index Document (0 LLM Tokens)
            </button>
          </form>
        </div>

        {/* Right Column: Chunk & Heading Hierarchy Inspector (7 cols) */}
        <div className="space-y-4 lg:col-span-7">
          {selectedDoc ? (
            <div className="rounded-lg border border-[#27272A] bg-[#111114]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272A] px-4 py-3">
                <div>
                  <h2 className="font-mono text-sm font-semibold text-white">
                    {selectedDoc.title}
                  </h2>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                    <span className="inline-flex items-center gap-1">
                      <Hash className="h-3 w-3" />
                      sha256:{selectedDoc.content_hash.slice(0, 16)}…
                    </span>
                    <span>·</span>
                    <span>{selectedDocChunks.length} semantic chunks</span>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1 rounded border border-[#27272A] bg-[#09090B] px-2 py-1 font-mono text-[10px] text-zinc-300">
                  <Layers className="h-3 w-3 text-[#10B981]" />
                  Heading-Aware Chunker
                </span>
              </div>

              <div className="divide-y divide-[#27272A]">
                {selectedDocChunks.map((chunk, idx) => (
                  <div key={chunk.id} className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[#27272A] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                          CHUNK #{idx + 1}
                        </span>
                        <span className="font-mono text-xs font-medium text-[#10B981]">
                          § {chunk.section_heading}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                        <span>~{chunk.token_estimate} tokens</span>
                        <span>·</span>
                        <span>id:{chunk.id.slice(0, 8)}</span>
                      </div>
                    </div>
                    <p className="mt-2.5 whitespace-pre-wrap rounded border border-[#27272A] bg-[#09090B] p-3 text-xs leading-relaxed text-zinc-300">
                      {chunk.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-[#27272A] bg-[#111114] text-xs text-zinc-500">
              <Database className="mb-2 h-6 w-6 text-zinc-600" />
              Select a document on the left to inspect its deterministic chunks.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
