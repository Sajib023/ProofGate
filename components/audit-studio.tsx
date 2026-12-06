"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Filter,
  Loader2,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Upload,
  X,
} from "lucide-react";
import { CheckpointGate } from "@/components/checkpoint-gate";
import { EvidenceInspector } from "@/components/evidence-inspector";
import { FrugalityHud } from "@/components/frugality-hud";
import { StatusPill, WorkspaceNavBar } from "@/components/status-pill";
import type {
  AuditItemRow,
  AuditRunRow,
  DocChunkRow,
  RetrievedChunk,
  WorkspaceRow,
} from "@/lib/types";
import {
  computeExportGateSummary,
  getRiskSortPriority,
  isHumanResolved,
  requiresHumanGate,
} from "@/lib/types";

type QueueFilter =
  | "ALL"
  | "NEEDS_GATE"
  | "CONFLICTING"
  | "UNSUPPORTED"
  | "PARTIAL"
  | "SUPPORTED"
  | "HUMAN_VERIFIED";

export function AuditStudio({
  workspace,
  initialRuns,
  initialRun,
  initialItems,
  chunksById,
  docCount,
  groqConfigured,
}: {
  workspace: WorkspaceRow;
  initialRuns: AuditRunRow[];
  initialRun: AuditRunRow | null;
  initialItems: AuditItemRow[];
  chunksById: Record<string, Omit<DocChunkRow, "embedding">>;
  docCount: number;
  groqConfigured: boolean;
}) {
  const router = useRouter();
  const [runs, setRuns] = useState<AuditRunRow[]>(initialRuns);
  const [currentRun, setCurrentRun] = useState<AuditRunRow | null>(initialRun);
  const [items, setItems] = useState<AuditItemRow[]>(initialItems);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(
    initialItems[0]?.id ?? null
  );
  const [activeEvaluatingId, setActiveEvaluatingId] = useState<string | null>(
    null
  );
  const [isRunningBatch, setIsRunningBatch] = useState<boolean>(false);
  const [selectedModel, setSelectedModel] = useState<string>(
    "openai/gpt-oss-20b"
  );
  const [filter, setFilter] = useState<QueueFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortByRisk, setSortByRisk] = useState<boolean>(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [guardrailNotice, setGuardrailNotice] = useState<string | null>(null);
  const [liveDocCount, setLiveDocCount] = useState<number>(docCount);

  const [retrievedMap, setRetrievedMap] = useState<
    Record<string, RetrievedChunk[]>
  >({});

  // CSV Upload Modal State
  const [showCsvModal, setShowCsvModal] = useState<boolean>(false);
  const [csvRunName, setCsvRunName] = useState<string>("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [uploadingCsv, setUploadingCsv] = useState<boolean>(false);

  const abortBatchRef = useRef<boolean>(false);

  const gateSummary = useMemo(
    () => computeExportGateSummary(items),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (filter === "NEEDS_GATE") {
        if (!requiresHumanGate(item.agent_status) || isHumanResolved(item)) {
          return false;
        }
      } else if (filter === "CONFLICTING") {
        if (item.agent_status !== "CONFLICTING") return false;
      } else if (filter === "UNSUPPORTED") {
        if (item.agent_status !== "UNSUPPORTED") return false;
      } else if (filter === "PARTIAL") {
        if (item.agent_status !== "PARTIAL") return false;
      } else if (filter === "SUPPORTED") {
        if (item.agent_status !== "SUPPORTED") return false;
      } else if (filter === "HUMAN_VERIFIED") {
        if (!isHumanResolved(item)) return false;
      }

      if (!q) return true;
      return (
        item.control_id.toLowerCase().includes(q) ||
        item.domain.toLowerCase().includes(q) ||
        item.question_text.toLowerCase().includes(q)
      );
    });

    if (!sortByRisk) {
      return [...list].sort((a, b) => a.sort_order - b.sort_order);
    }

    return [...list].sort((a, b) => {
      const prioDiff = getRiskSortPriority(a) - getRiskSortPriority(b);
      if (prioDiff !== 0) return prioDiff;
      return a.sort_order - b.sort_order;
    });
  }, [items, filter, searchQuery, sortByRisk]);

  const selectedItem = useMemo(
    () =>
      items.find((i) => i.id === selectedItemId) ??
      filteredItems[0] ??
      items[0] ??
      null,
    [items, selectedItemId, filteredItems]
  );

  const evaluateSingleItem = async (
    itemId: string,
    autoSelectOnFinish = false
  ): Promise<boolean> => {
    setActiveEvaluatingId(itemId);
    setBannerError(null);

    try {
      const res = await fetch("/api/audit/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: itemId,
          preferred_model: selectedModel,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        item?: AuditItemRow;
        run?: AuditRunRow;
        guardrail_triggered?: boolean;
        guardrail_notes?: string[];
        retrieved_chunks?: RetrievedChunk[];
      };

      if (!res.ok || !data.item || !data.run) {
        throw new Error(data.error || "Failed to evaluate question.");
      }

      const updatedItem = data.item;
      const updatedRun = data.run;

      setItems((prev) =>
        prev.map((row) => (row.id === updatedItem.id ? updatedItem : row))
      );
      setCurrentRun(updatedRun);
      setRuns((prev) =>
        prev.map((r) => (r.id === updatedRun.id ? updatedRun : r))
      );

      if (Array.isArray(data.retrieved_chunks)) {
        setRetrievedMap((prev) => ({
          ...prev,
          [updatedItem.id]: data.retrieved_chunks as RetrievedChunk[],
        }));
      }

      if (data.guardrail_triggered) {
        setGuardrailNotice(
          `Post-LLM Citation Verifier downgraded ${updatedItem.control_id} from SUPPORTED to PARTIAL (Citation verification failed).`
        );
      }

      if (autoSelectOnFinish) {
        setSelectedItemId(updatedItem.id);
      }

      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Evaluation request failed.";
      setBannerError(msg);
      return false;
    } finally {
      setActiveEvaluatingId(null);
    }
  };

  const handleStartSequentialRun = async () => {
    if (!currentRun || isRunningBatch) return;

    const pendingQueue = items.filter((i) => i.agent_status === "PENDING");
    const queue = pendingQueue.length > 0 ? pendingQueue : items;

    if (queue.length === 0) return;

    abortBatchRef.current = false;
    setIsRunningBatch(true);
    setBannerError(null);
    setGuardrailNotice(null);

    for (let idx = 0; idx < queue.length; idx++) {
      if (abortBatchRef.current) break;

      const target = queue[idx];
      setSelectedItemId(target.id);
      const ok = await evaluateSingleItem(target.id, false);
      if (!ok) {
        // Stop sequential runner cleanly on configuration or hard API error
        break;
      }

      // Frugal client-side pacing (~550ms) to respect Groq free-tier 30 RPM & 8k TPM
      if (idx < queue.length - 1 && !abortBatchRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 550));
      }
    }

    setIsRunningBatch(false);
  };

  const handleStopRun = () => {
    abortBatchRef.current = true;
    setIsRunningBatch(false);
  };

  const handleUploadNewCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvFile) return;

    setUploadingCsv(true);
    setBannerError(null);
    try {
      const form = new FormData();
      form.append("workspace_id", workspace.id);
      form.append("name", csvRunName.trim() || csvFile.name.replace(/\.csv$/i, ""));
      form.append("file", csvFile);

      const res = await fetch("/api/audit/create", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as {
        error?: string;
        run?: AuditRunRow;
        items?: AuditItemRow[];
      };

      if (!res.ok || !data.run || !data.items) {
        throw new Error(data.error || "CSV upload failed.");
      }

      setRuns((prev) => [data.run as AuditRunRow, ...prev]);
      setCurrentRun(data.run);
      setItems(data.items);
      setSelectedItemId(data.items[0]?.id ?? null);
      setShowCsvModal(false);
      setCsvFile(null);
      setCsvRunName("");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "CSV upload failed.");
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleSwitchRun = (runId: string) => {
    router.push(`/workspace/${workspace.id}?runId=${encodeURIComponent(runId)}`);
    router.refresh();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#09090B] text-zinc-100">
      <WorkspaceNavBar
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        isDemo={workspace.is_demo}
        activeTab="studio"
        docCount={liveDocCount}
        unresolvedCount={gateSummary.unresolvedGatedCount}
      />

      {currentRun ? (
        <FrugalityHud
          runId={currentRun.id}
          runName={currentRun.name}
          items={items}
          gate={gateSummary}
          isRunning={isRunningBatch}
          selectedModel={selectedModel}
          onSelectModel={setSelectedModel}
          onStartRun={handleStartSequentialRun}
          onStopRun={handleStopRun}
        />
      ) : (
        <div className="border-b border-[#27272A] bg-[#111114] px-4 py-3">
          <div className="mx-auto flex max-w-[1680px] items-center justify-between">
            <span className="text-xs text-zinc-400">
              No questionnaire loaded in this workspace yet. Upload a CSV security questionnaire to start auditing.
            </span>
            <button
              type="button"
              onClick={() => setShowCsvModal(true)}
              className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-zinc-950"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload CSV Questionnaire
            </button>
          </div>
        </div>
      )}

      {!groqConfigured && (
        <div className="border-b border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2 text-xs text-[#F59E0B]">
          <div className="mx-auto flex max-w-[1680px] items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>GROQ_API_KEY not detected:</strong> Stage 2 deterministic 0-token short-circuit items work immediately, and Stage 3 open-weight LLM claim verification activates as soon as you add a free Groq API key in <code className="rounded bg-black/30 px-1 py-0.5">.env.local</code>.
            </span>
          </div>
        </div>
      )}

      {bannerError && (
        <div className="border-b border-[#F43F5E]/35 bg-[#F43F5E]/12 px-4 py-2 text-xs text-[#F43F5E]">
          <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-2">
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {guardrailNotice && (
        <div className="border-b border-[#06B6D4]/35 bg-[#06B6D4]/12 px-4 py-2 text-xs text-[#06B6D4]">
          <div className="mx-auto flex max-w-[1680px] items-center justify-between gap-2">
            <span>{guardrailNotice}</span>
            <button
              type="button"
              onClick={() => setGuardrailNotice(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Pane Studio Layout */}
      <div className="mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 lg:grid-cols-12">
        {/* LEFT RAIL: Risk-Sorted Questionnaire Queue (3 cols) */}
        <aside className="flex flex-col border-b border-[#27272A] bg-[#09090B] lg:col-span-3 lg:h-[calc(100vh-112px)] lg:border-r lg:border-b-0">
          {/* Run Switcher + Upload CSV */}
          <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-3 py-2">
            {runs.length > 1 ? (
              <select
                value={currentRun?.id ?? ""}
                onChange={(e) => handleSwitchRun(e.target.value)}
                className="max-w-[200px] truncate rounded border border-[#27272A] bg-[#111114] px-2 py-1 text-xs text-zinc-200"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-mono text-[11px] text-zinc-400">
                REVIEW QUEUE ({filteredItems.length}/{items.length})
              </span>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSortByRisk((s) => !s)}
                title="Toggle Risk Priority Sort vs Original CSV Order"
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] transition ${
                  sortByRisk
                    ? "border-[#A855F7]/40 bg-[#A855F7]/12 text-[#A855F7]"
                    : "border-[#27272A] bg-[#111114] text-zinc-400"
                }`}
              >
                <Filter className="h-2.5 w-2.5" />
                {sortByRisk ? "RISK SORT" : "CSV ORDER"}
              </button>

              <button
                type="button"
                onClick={() => setShowCsvModal(true)}
                title="Upload New CSV Questionnaire"
                className="inline-flex items-center gap-1 rounded border border-[#27272A] bg-[#111114] px-2 py-1 font-mono text-[10px] text-zinc-300 hover:border-zinc-600"
              >
                <Plus className="h-3 w-3" />
                CSV
              </button>
            </div>
          </div>

          {/* Search & Status Filter Pills */}
          <div className="space-y-2 border-b border-[#27272A] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter control ID, domain, or text..."
                className="w-full rounded border border-[#27272A] bg-[#111114] py-1.5 pr-3 pl-8 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: "ALL", label: `All (${items.length})` },
                  {
                    id: "NEEDS_GATE",
                    label: `Gated (${gateSummary.unresolvedGatedCount})`,
                  },
                  {
                    id: "CONFLICTING",
                    label: `Conflict (${gateSummary.conflictingCount})`,
                  },
                  {
                    id: "UNSUPPORTED",
                    label: `Gap (${gateSummary.unsupportedCount})`,
                  },
                  {
                    id: "PARTIAL",
                    label: `Partial (${gateSummary.partialCount})`,
                  },
                  {
                    id: "SUPPORTED",
                    label: `Supported (${gateSummary.supportedCount})`,
                  },
                  {
                    id: "HUMAN_VERIFIED",
                    label: `Verified (${gateSummary.humanVerifiedTotalCount})`,
                  },
                ] as { id: QueueFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] transition ${
                    filter === tab.id
                      ? "border-zinc-400 bg-zinc-800 text-white"
                      : "border-[#27272A] bg-[#111114] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Queue List */}
          <div className="flex-1 divide-y divide-[#27272A] overflow-y-auto">
            {filteredItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                No controls match the active filter.
              </div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const isEvaluating = activeEvaluatingId === item.id;
                const unresolvedGate =
                  requiresHumanGate(item.agent_status) && !isHumanResolved(item);

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedItemId(item.id)}
                    className={`flex w-full flex-col items-start gap-1.5 px-3.5 py-3 text-left transition ${
                      isSelected
                        ? "bg-[#16161A] ring-1 ring-inset ring-zinc-700"
                        : "hover:bg-[#111114]"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-zinc-100">
                          {item.control_id}
                        </span>
                        {unresolvedGate && (
                          <span
                            title="Requires Founder Checkpoint"
                            className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]"
                          />
                        )}
                      </div>

                      {isEvaluating ? (
                        <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#10B981]">
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          VERIFYING
                        </span>
                      ) : (
                        <StatusPill
                          agentStatus={item.agent_status}
                          humanStatus={item.human_status}
                          compact
                        />
                      )}
                    </div>

                    <span className="font-mono text-[10px] text-zinc-500">
                      {item.domain}
                    </span>

                    <p className="line-clamp-2 text-xs leading-snug text-zinc-300">
                      {item.question_text}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* CENTER PANE: Selected Control, Verified vs Missing Diff & Checkpoint Gate (5 cols) */}
        <main className="flex flex-col border-b border-[#27272A] bg-[#09090B] lg:col-span-5 lg:h-[calc(100vh-112px)] lg:overflow-y-auto lg:border-r lg:border-b-0">
          {selectedItem ? (
            <div className="space-y-4 p-5">
              {/* Control Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#27272A] pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-[#27272A] bg-[#111114] px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {selectedItem.control_id}
                    </span>
                    <span className="text-xs text-zinc-400">
                      {selectedItem.domain}
                    </span>
                    <StatusPill
                      agentStatus={selectedItem.agent_status}
                      humanStatus={selectedItem.human_status}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={activeEvaluatingId === selectedItem.id || isRunningBatch}
                  onClick={() => evaluateSingleItem(selectedItem.id, true)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#27272A] bg-[#111114] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-[#10B981]/50 hover:text-white disabled:opacity-50"
                >
                  {activeEvaluatingId === selectedItem.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#10B981]" />
                  ) : (
                    <Play className="h-3 w-3 text-[#10B981]" />
                  )}
                  <span>
                    {selectedItem.agent_status === "PENDING"
                      ? "Verify Question"
                      : "Re-Verify"}
                  </span>
                </button>
              </div>

              {/* Question Prompt */}
              <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
                <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                  Enterprise Questionnaire Requirement
                </div>
                <p className="mt-1.5 text-sm font-medium leading-relaxed text-zinc-100">
                  {selectedItem.question_text}
                </p>

                {selectedItem.agent_status !== "PENDING" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#27272A] pt-2.5 font-mono text-[10px] text-zinc-400">
                    <span>
                      Confidence:{" "}
                      <strong className="text-zinc-200">
                        {Math.round(selectedItem.confidence_score * 100)}%
                      </strong>
                    </span>
                    <span className="text-zinc-700">|</span>
                    <span>Model: {selectedItem.model_used ?? "—"}</span>
                    <span className="text-zinc-700">|</span>
                    <span>
                      Tokens:{" "}
                      {(
                        selectedItem.prompt_tokens +
                        selectedItem.completion_tokens
                      ).toLocaleString()}{" "}
                      ({selectedItem.prompt_tokens}p /{" "}
                      {selectedItem.completion_tokens}c)
                    </span>
                    <span className="text-zinc-700">|</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5" />
                      {selectedItem.latency_ms}ms
                    </span>
                  </div>
                )}
              </div>

              {/* Verified Claims vs Missing / Conflicting Evidence Diff Cards */}
              {selectedItem.agent_status !== "PENDING" && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {/* Verified Claims Card */}
                  <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/6 p-3.5">
                    <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified by Evidence ({selectedItem.verified_claims.length})
                    </div>
                    {selectedItem.verified_claims.length > 0 ? (
                      <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-200">
                        {selectedItem.verified_claims.map((claim, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                            <span>{claim}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-zinc-500">
                        No affirmative sub-claims verified in uploaded docs.
                      </p>
                    )}
                  </div>

                  {/* Missing or Conflicting Evidence Card */}
                  <div
                    className={`rounded-lg border p-3.5 ${
                      selectedItem.agent_status === "CONFLICTING"
                        ? "border-[#A855F7]/35 bg-[#A855F7]/8"
                        : selectedItem.missing_evidence.length > 0
                          ? "border-[#F59E0B]/35 bg-[#F59E0B]/8"
                          : "border-[#27272A] bg-[#111114]"
                    }`}
                  >
                    <div
                      className={`flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                        selectedItem.agent_status === "CONFLICTING"
                          ? "text-[#A855F7]"
                          : selectedItem.missing_evidence.length > 0
                            ? "text-[#F59E0B]"
                            : "text-zinc-400"
                      }`}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {selectedItem.agent_status === "CONFLICTING"
                        ? "Policy Contradictions Detected"
                        : `Missing / Unverified Scope (${selectedItem.missing_evidence.length})`}
                    </div>
                    {selectedItem.missing_evidence.length > 0 ? (
                      <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-200">
                        {selectedItem.missing_evidence.map((gap, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                            <span>{gap}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-zinc-500">
                        All sub-requirements verified by verbatim quotes.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Agent Grounded Draft Answer */}
              {selectedItem.agent_status !== "PENDING" && (
                <div className="rounded-lg border border-[#27272A] bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      Agent Grounded Draft Answer
                    </span>
                    {isHumanResolved(selectedItem) && (
                      <span className="font-mono text-[10px] text-[#06B6D4]">
                        Overridden by Founder ({selectedItem.human_status})
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                    {selectedItem.draft_answer}
                  </p>
                </div>
              )}

              {/* Mandatory Founder Checkpoint Decision Gate */}
              <CheckpointGate
                key={`${selectedItem.id}-${selectedItem.agent_status}-${selectedItem.reviewed_at ?? "unreviewed"}`}
                item={selectedItem}
                onDecisionSaved={({ item: updatedItem, run: updatedRun, promotedDocId }) => {
                  setItems((prev) =>
                    prev.map((row) =>
                      row.id === updatedItem.id ? updatedItem : row
                    )
                  );
                  setCurrentRun(updatedRun);
                  if (promotedDocId) {
                    setLiveDocCount((c) => Math.max(c, docCount + 1));
                  }
                }}
              />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-xs text-zinc-500">
              Upload or select a questionnaire run to inspect security controls.
            </div>
          )}
        </main>

        {/* RIGHT PANE: Source Evidence Inspector (4 cols) */}
        <section className="bg-[#111114]/60 lg:col-span-4 lg:h-[calc(100vh-112px)]">
          <EvidenceInspector
            item={selectedItem}
            chunksById={chunksById}
            sessionRetrievedChunks={
              selectedItem ? (retrievedMap[selectedItem.id] ?? []) : []
            }
          />
        </section>
      </div>

      {/* Modal: Upload New CSV Questionnaire */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-lg border border-[#27272A] bg-[#111114] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
              <h3 className="text-sm font-semibold text-zinc-100">
                Upload Enterprise CSV Questionnaire
              </h3>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUploadNewCsv} className="mt-4 space-y-3">
              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  Audit Run Name
                </label>
                <input
                  type="text"
                  value={csvRunName}
                  onChange={(e) => setCsvRunName(e.target.value)}
                  placeholder="e.g., Acme Corp Vendor Security RFP Q4"
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 focus:border-[#10B981] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  CSV File (columns: control_id, domain, question)
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  required
                  onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-[#27272A] file:px-2.5 file:py-1 file:text-xs file:text-zinc-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCsvModal(false)}
                  className="rounded border border-[#27272A] px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!csvFile || uploadingCsv}
                  className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3.5 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-50"
                >
                  {uploadingCsv && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Create Audit Run
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
