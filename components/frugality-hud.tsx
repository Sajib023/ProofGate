"use client";

import {
  Cpu,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Play,
  Square,
  Unlock,
  Zap,
} from "lucide-react";
import type { AuditItemRow, ExportGateSummary } from "@/lib/types";

export function FrugalityHud({
  runId,
  runName,
  items,
  gate,
  isRunning,
  selectedModel,
  onSelectModel,
  onStartRun,
  onStopRun,
}: {
  runId: string;
  runName: string;
  items: AuditItemRow[];
  gate: ExportGateSummary;
  isRunning: boolean;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  onStartRun: () => void;
  onStopRun: () => void;
}) {
  const evaluatedCount = gate.totalQuestions - gate.pendingCount;
  const progressPct =
    gate.totalQuestions > 0
      ? Math.round((evaluatedCount / gate.totalQuestions) * 100)
      : 0;

  const totalPromptTokens = items.reduce(
    (sum, i) => sum + (i.prompt_tokens || 0),
    0
  );
  const totalCompletionTokens = items.reduce(
    (sum, i) => sum + (i.completion_tokens || 0),
    0
  );
  const totalTokens = totalPromptTokens + totalCompletionTokens;
  const shortCircuitSkips = items.filter(
    (i) => i.retrieval_mode === "short_circuit"
  ).length;

  const triggerDownload = (format: "csv" | "markdown") => {
    if (gate.isExportLocked) return;
    const anchor = document.createElement("a");
    anchor.href = `/api/audit/export?runId=${encodeURIComponent(runId)}&format=${format}`;
    anchor.download = "";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  return (
    <div className="border-b border-[#27272A] bg-[#111114] px-4 py-2.5">
      <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3">
        {/* Left: Run Title, Progress Bar & Sequential Runner */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[200px]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-zinc-200 max-w-[260px]">
                {runName}
              </span>
              <span className="font-mono text-[11px] text-zinc-400">
                {evaluatedCount}/{gate.totalQuestions} ({progressPct}%)
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#27272A]">
              <div
                className="h-full rounded-full bg-[#10B981] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {isRunning ? (
            <button
              type="button"
              onClick={onStopRun}
              className="inline-flex items-center gap-1.5 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-3 py-1.5 text-xs font-medium text-[#F43F5E] transition hover:bg-[#F43F5E]/25"
            >
              <Square className="h-3 w-3 fill-current" />
              Pause Verifier
            </button>
          ) : gate.pendingCount > 0 ? (
            <button
              type="button"
              onClick={onStartRun}
              className="inline-flex items-center gap-1.5 rounded border border-[#10B981]/50 bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-[#10B981]/90"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {evaluatedCount === 0
                ? `Run Grounded Audit (${gate.pendingCount}Q)`
                : `Resume Audit (${gate.pendingCount} Left)`}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartRun}
              className="inline-flex items-center gap-1.5 rounded border border-[#27272A] bg-[#18181B] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-white"
            >
              <Play className="h-3 w-3" />
              Re-Verify All
            </button>
          )}

          <div className="flex items-center gap-1.5 rounded border border-[#27272A] bg-[#09090B] px-2 py-1">
            <Cpu className="h-3.5 w-3.5 text-zinc-400" />
            <label htmlFor="groq-model-select" className="sr-only">
              Groq Open-Weight Verifier Model
            </label>
            <select
              id="groq-model-select"
              value={selectedModel}
              onChange={(e) => onSelectModel(e.target.value)}
              disabled={isRunning}
              className="bg-transparent font-mono text-[11px] text-zinc-300 focus:outline-none disabled:opacity-60"
            >
              <option value="openai/gpt-oss-20b" className="bg-[#111114]">
                openai/gpt-oss-20b (Fast Verifier)
              </option>
              <option value="openai/gpt-oss-120b" className="bg-[#111114]">
                openai/gpt-oss-120b (Deep Reasoning)
              </option>
              <option value="qwen/qwen3.8-27b" className="bg-[#111114]">
                qwen/qwen3.8-27b (Open-Weight)
              </option>
            </select>
          </div>
        </div>

        {/* Center: Live Frugality & Equal Access Telemetry */}
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <div
            className="flex items-center gap-1.5 rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-zinc-300"
            title={`Prompt: ${totalPromptTokens} | Completion: ${totalCompletionTokens}`}
          >
            <Zap className="h-3 w-3 text-[#F59E0B]" />
            <span>{totalTokens.toLocaleString()} tok</span>
            <span className="text-zinc-600">|</span>
            <span className="text-zinc-400">
              {shortCircuitSkips} 0-tok skip{shortCircuitSkips === 1 ? "" : "s"}
            </span>
          </div>

          <div className="flex items-center gap-1.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1 text-[#10B981]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            <span>$0.00 EQUAL ACCESS</span>
          </div>
        </div>

        {/* Right: Hard-Locked / Unlocked Export Gate */}
        <div className="flex flex-wrap items-center gap-2">
          {gate.isExportLocked ? (
            <div className="flex items-center gap-2 rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-1 text-xs text-[#F59E0B]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span className="font-mono text-[11px]">
                {gate.lockReason ??
                  `${gate.unresolvedGatedCount} gated items require founder judgment before export`}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 rounded border border-[#06B6D4]/35 bg-[#06B6D4]/10 px-2.5 py-1 font-mono text-[11px] text-[#06B6D4]">
              <Unlock className="h-3.5 w-3.5" />
              <span>GATE UNLOCKED ({gate.resolvedGatedCount}/{gate.totalGatedCount} REVIEWED)</span>
            </div>
          )}

          <button
            type="button"
            disabled={gate.isExportLocked}
            onClick={() => triggerDownload("csv")}
            title={
              gate.isExportLocked
                ? gate.lockReason ?? "Resolve all gated items to unlock CSV export"
                : "Download Verified CSA CAIQ / RFP CSV"
            }
            className="inline-flex items-center gap-1.5 rounded border border-[#27272A] bg-[#18181B] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#10B981]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#10B981]" />
            <span>Verified CSV</span>
            <Download className="h-3 w-3 text-zinc-400" />
          </button>

          <button
            type="button"
            disabled={gate.isExportLocked}
            onClick={() => triggerDownload("markdown")}
            title={
              gate.isExportLocked
                ? gate.lockReason ?? "Resolve all gated items to unlock Dossier export"
                : "Download Verified Markdown Compliance Dossier"
            }
            className="inline-flex items-center gap-1.5 rounded border border-[#27272A] bg-[#18181B] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#06B6D4]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5 text-[#06B6D4]" />
            <span>Compliance Dossier</span>
            <Download className="h-3 w-3 text-zinc-400" />
          </button>
        </div>
      </div>
    </div>
  );
}
