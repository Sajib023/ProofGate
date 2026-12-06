"use client";

import { BookMarked, Database, FileSearch, Quote, Sparkles } from "lucide-react";
import type { AuditItemRow, DocChunkRow, RetrievedChunk } from "@/lib/types";

function renderHighlightedContent(content: string, quote?: string) {
  if (!quote || quote.trim().length < 8) {
    return <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">{content}</p>;
  }

  const idx = content.toLowerCase().indexOf(quote.trim().toLowerCase());
  if (idx === -1) {
    return (
      <div className="space-y-2">
        <blockquote className="rounded border-l-2 border-[#10B981] bg-[#10B981]/10 px-2.5 py-1.5 text-xs italic text-zinc-100">
          &ldquo;{quote}&rdquo;
        </blockquote>
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">
          {content}
        </p>
      </div>
    );
  }

  const before = content.slice(0, idx);
  const match = content.slice(idx, idx + quote.trim().length);
  const after = content.slice(idx + quote.trim().length);

  return (
    <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">
      {before}
      <mark className="rounded bg-[#10B981]/25 px-1 py-0.5 font-medium text-emerald-100 ring-1 ring-[#10B981]/50">
        {match}
      </mark>
      {after}
    </p>
  );
}

export function EvidenceInspector({
  item,
  chunksById,
  sessionRetrievedChunks,
}: {
  item: AuditItemRow | null;
  chunksById: Record<string, Omit<DocChunkRow, "embedding">>;
  sessionRetrievedChunks: RetrievedChunk[];
}) {
  if (!item) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-zinc-500">
        <FileSearch className="mb-2 h-6 w-6 text-zinc-600" />
        Select a questionnaire item on the left to inspect verbatim policy citations and Hybrid RRF scores.
      </div>
    );
  }

  const citations = item.citations ?? [];
  const citedChunkIds = new Set(citations.map((c) => c.chunk_id));
  const extraRetrieved = sessionRetrievedChunks.filter(
    (rc) => !citedChunkIds.has(rc.id)
  );

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[#27272A] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BookMarked className="h-3.5 w-3.5 text-[#10B981]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Source Evidence Inspector
            </h2>
          </div>
          <span className="rounded border border-[#27272A] bg-[#09090B] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {item.retrieval_mode ?? "awaiting_run"}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">
          Deterministic Citation Verifier enforces exact chunk UUID &amp; verbatim substring match.
        </p>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {item.agent_status === "PENDING" && (
          <div className="rounded-lg border border-dashed border-[#27272A] bg-[#09090B] p-5 text-center text-xs text-zinc-500">
            Pending evaluation. Click{" "}
            <span className="font-medium text-zinc-300">Run Grounded Audit</span>{" "}
            or{" "}
            <span className="font-medium text-zinc-300">Verify Question</span>{" "}
            to execute Hybrid RRF retrieval.
          </div>
        )}

        {item.retrieval_mode === "short_circuit" && (
          <div className="rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/8 p-3.5">
            <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#F59E0B]">
              <Sparkles className="h-3.5 w-3.5" />
              STAGE 2 DETERMINISTIC SHORT-CIRCUIT (0 TOKENS)
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
              Top retrieved chunk fell below the lexical &amp; semantic overlap threshold. ProofGate skipped the Groq API call entirely to save rate-limit budget and prevent ungrounded fabrication.
            </p>
          </div>
        )}

        {/* Verified Citations */}
        {citations.length > 0 && (
          <div className="space-y-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">
              Verified Verbatim Citations ({citations.length})
            </div>

            {citations.map((cit, idx) => {
              const fullChunk =
                chunksById[cit.chunk_id] ??
                sessionRetrievedChunks.find((c) => c.id === cit.chunk_id);

              return (
                <div
                  key={`${cit.chunk_id}-${idx}`}
                  className="rounded-lg border border-[#10B981]/35 bg-[#09090B] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#27272A] pb-2">
                    <div>
                      <div className="font-mono text-xs font-semibold text-zinc-100">
                        {cit.doc_title}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        § {cit.section_heading}
                      </div>
                    </div>
                    <span className="rounded border border-[#10B981]/30 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#10B981]">
                      RRF {Number(cit.rrf_score ?? 0).toFixed(4)}
                    </span>
                  </div>

                  {/* Hybrid RRF Telemetry Breakdown */}
                  <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px] text-zinc-400">
                    <span className="rounded bg-[#16161A] px-1.5 py-0.5">
                      FTS Rank: {cit.fts_rank ? `#${cit.fts_rank}` : "—"}
                    </span>
                    <span className="rounded bg-[#16161A] px-1.5 py-0.5">
                      Vec Rank: {cit.vector_rank ? `#${cit.vector_rank}` : "fts+trgm"}
                    </span>
                    {typeof cit.similarity_score === "number" &&
                      cit.similarity_score > 0 && (
                        <span className="rounded bg-[#16161A] px-1.5 py-0.5">
                          Sim: {cit.similarity_score.toFixed(3)}
                        </span>
                      )}
                  </div>

                  <div className="mt-3">
                    {fullChunk ? (
                      renderHighlightedContent(fullChunk.content, cit.quote)
                    ) : (
                      <blockquote className="flex items-start gap-2 rounded border-l-2 border-[#10B981] bg-[#10B981]/10 p-2.5 text-xs italic text-zinc-100">
                        <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                        <span>&ldquo;{cit.quote}&rdquo;</span>
                      </blockquote>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {item.agent_status !== "PENDING" &&
          citations.length === 0 &&
          item.retrieval_mode !== "short_circuit" && (
            <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-3.5 text-xs text-zinc-400">
              No verbatim quote substantiated this control in the retrieved chunks. Review any candidate context chunks below or record a founder decision.
            </div>
          )}

        {/* Additional Candidate Chunks from Top-3 Hybrid RRF */}
        {extraRetrieved.length > 0 && (
          <div className="space-y-2.5 pt-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              <Database className="h-3 w-3" />
              Other Retrieved Context Chunks ({extraRetrieved.length})
            </div>

            {extraRetrieved.map((chunk) => (
              <div
                key={chunk.id}
                className="rounded-lg border border-[#27272A] bg-[#09090B] p-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#27272A] pb-1.5">
                  <div className="truncate font-mono text-[11px] text-zinc-200">
                    {chunk.doc_title}{" "}
                    <span className="text-zinc-500">§ {chunk.section_heading}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-400">
                    RRF {chunk.rrf_score.toFixed(4)}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px] text-zinc-500">
                  <span>FTS: {chunk.fts_rank ? `#${chunk.fts_rank}` : "—"}</span>
                  <span>·</span>
                  <span>
                    Vec: {chunk.vector_rank ? `#${chunk.vector_rank}` : "fts+trgm"}
                  </span>
                  <span>·</span>
                  <span>~{chunk.token_estimate} tok</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">
                  {chunk.content}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
