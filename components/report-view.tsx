"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Cpu,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Zap,
} from "lucide-react";
import { StatusPill, WorkspaceNavBar } from "@/components/status-pill";
import type {
  AuditDecisionRow,
  AuditItemRow,
  AuditRunRow,
  WorkspaceRow,
} from "@/lib/types";
import { computeExportGateSummary } from "@/lib/types";

export function ReportView({
  workspace,
  run,
  items,
  decisions,
  docCount,
}: {
  workspace: WorkspaceRow;
  run: AuditRunRow | null;
  items: AuditItemRow[];
  decisions: AuditDecisionRow[];
  docCount: number;
}) {
  const [copied, setCopied] = useState<boolean>(false);

  const gate = useMemo(() => computeExportGateSummary(items), [items]);

  const metrics = useMemo(() => {
    const manualMinutes = run?.manual_baseline_minutes ?? items.length * 15;
    const agentTotalMs = items.reduce((s, i) => s + (i.latency_ms || 0), 0);
    const agentSeconds = Math.round(agentTotalMs / 1000);
    const humanReviewSeconds =
      run?.actual_review_seconds && run.actual_review_seconds > 0
        ? run.actual_review_seconds
        : decisions.reduce((s, d) => s + (d.review_duration_seconds || 20), 0);

    const assistedTotalSeconds = agentSeconds + humanReviewSeconds;
    const assistedMinutes = Number((assistedTotalSeconds / 60).toFixed(1));
    const manualSeconds = manualMinutes * 60;
    const savedMinutes = Math.max(0, manualMinutes - assistedMinutes);
    const savedHours = Number((savedMinutes / 60).toFixed(2));
    const pctSaved =
      manualSeconds > 0
        ? Math.max(
            0,
            Math.min(
              99.4,
              Number(
                (((manualSeconds - assistedTotalSeconds) / manualSeconds) * 100).toFixed(1)
              )
            )
          )
        : 0;

    const totalPrompt = items.reduce((s, i) => s + (i.prompt_tokens || 0), 0);
    const totalCompletion = items.reduce(
      (s, i) => s + (i.completion_tokens || 0),
      0
    );
    const totalTokens = totalPrompt + totalCompletion;
    const evaluatedItems = items.filter((i) => i.agent_status !== "PENDING");
    const shortCircuitCount = items.filter(
      (i) => i.retrieval_mode === "short_circuit"
    ).length;
    const avgTokensPerQuestion =
      evaluatedItems.length > 0
        ? Math.round(totalTokens / evaluatedItems.length)
        : 0;

    const modelCounts = new Map<string, number>();
    for (const item of evaluatedItems) {
      const m = item.model_used || "unassigned";
      modelCounts.set(m, (modelCounts.get(m) ?? 0) + 1);
    }

    return {
      manualMinutes,
      manualHours: Number((manualMinutes / 60).toFixed(2)),
      agentSeconds,
      humanReviewSeconds,
      assistedMinutes,
      savedHours,
      pctSaved,
      totalPrompt,
      totalCompletion,
      totalTokens,
      shortCircuitCount,
      avgTokensPerQuestion,
      evaluatedCount: evaluatedItems.length,
      modelDistribution: Array.from(modelCounts.entries()),
    };
  }, [run, items, decisions]);

  const devpostMarkdown = useMemo(() => {
    const itemById = new Map(items.map((i) => [i.id, i]));
    const modelLines =
      metrics.modelDistribution.length > 0
        ? metrics.modelDistribution
            .map(([m, c]) => `  - \`${m}\`: ${c} question(s)`)
            .join("\n")
        : "  - Awaiting evaluation run";

    const decisionRows =
      decisions.length > 0
        ? decisions
            .map((d) => {
              const item = itemById.get(d.item_id);
              return `| \`${item?.control_id ?? "N/A"}\` | \`${d.previous_agent_status}\` | **${d.decision_type}** | ${d.target_quarter ?? "—"} | ${d.rationale.replace(/\|/g, "\\|")} |`;
            })
            .join("\n")
        : "| _None yet_ | — | — | — | Resolve gated items in the Studio to populate the audit trail. |";

    return `## ProofGate — HETIC 2026 Impact, Frugality & Responsible AI Report

### 1. Quantitative Time-Saved Benchmark (${workspace.name})
- **Questionnaire Audited:** ${run?.name ?? "CSA CAIQ Lite"} (${items.length} security controls)
- **Manual Founder Baseline (15 min/question):** ${metrics.manualHours} hours (${metrics.manualMinutes} mins)
- **ProofGate Assisted Time:** ${metrics.assistedMinutes} mins (${metrics.agentSeconds}s automated retrieval + verification, ${metrics.humanReviewSeconds}s active founder checkpoint review)
- **Net Founder Time Saved:** **${metrics.savedHours} hours (${metrics.pctSaved}% reduction)** while increasing citation rigor.

### 2. Equal Access AI & Frugality Telemetry ($0.00 Runtime Cost)
- **Total Groq Open-Weight Tokens:** ${metrics.totalTokens.toLocaleString()} (${metrics.totalPrompt.toLocaleString()} prompt / ${metrics.totalCompletion.toLocaleString()} completion)
- **Average Budget per Question:** ${metrics.avgTokensPerQuestion} tokens (strictly capped top-3 chunks)
- **Deterministic 0-Token Short-Circuits:** ${metrics.shortCircuitCount} question(s) skipped LLM inference completely due to zero domain overlap
- **Total API Cost:** **$0.00** (100% Groq Free Tier + Supabase \`gte-small\` / PostgreSQL FTS+Trigram)
- **Model Routing Distribution:**
${modelLines}

### 3. Human Judgment by Design (Active Critical-Thinking Checkpoints)
- **Export Gate Policy:** Server-side \`HTTP 409 Conflict\` hard-locks CSV & Markdown exports whenever any control is \`PARTIAL\`, \`UNSUPPORTED\`, or \`CONFLICTING\`. Passive "Approve All" buttons are prohibited.
- **Evidence Breakdown:** ${gate.supportedCount} Supported · ${gate.partialCount} Partial · ${gate.unsupportedCount} Unsupported · ${gate.conflictingCount} Conflicting · ${gate.resolvedGatedCount}/${gate.totalGatedCount} Gated Checkpoints Resolved.

| Control ID | AI Assessment | Founder Decision | Target Quarter | Logged Founder Rationale |
| :--- | :--- | :--- | :--- | :--- |
${decisionRows}

### 4. Responsible AI, Privacy & Known Limitations
- **Anti-Hallucination Citation Verifier:** Every \`SUPPORTED\` output undergoes deterministic post-LLM verification confirming \`chunk_id\` membership in top-3 retrieved chunks and exact verbatim substring grounding. Ungrounded \`SUPPORTED\` claims are automatically downgraded to \`PARTIAL\`.
- **Zero Third-Party PII:** Preloaded with 100% synthetic B2B SaaS policies (*Kestrel Cloud*). Custom workspaces isolate tenant chunks by \`workspace_id\` and send only top-3 policy excerpts (never customer PII databases) to stateless inference.
- **Limitations & Failure Modes:** ProofGate verifies *documented* policy posture, not live cloud runtime configuration (e.g., it can prove an IAM policy mandates MFA or catch two docs contradicting on 30-day vs 90-day backup retention, but cannot inspect live AWS IAM consoles without human attestation). Legal counsel / founder sign-off remains mandatory before binding contractual submission.`;
  }, [workspace.name, run?.name, items, decisions, metrics, gate]);

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(devpostMarkdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const itemMap = useMemo(
    () => new Map(items.map((i) => [i.id, i])),
    [items]
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#09090B] text-zinc-100">
      <WorkspaceNavBar
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        isDemo={workspace.is_demo}
        activeTab="report"
        docCount={docCount}
        unresolvedCount={gate.unresolvedGatedCount}
      />

      {/* Top Action Bar */}
      <div className="border-b border-[#27272A] bg-[#111114] px-4 py-3">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-semibold text-white">
              Time-Saved, Frugality &amp; Responsible AI Telemetry
            </h1>
            <p className="text-xs text-zinc-400">
              Live HETIC 2026 evaluation benchmark for{" "}
              <span className="text-zinc-200">{run?.name ?? workspace.name}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-[#10B981]/90"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied Hackathon Report Markdown!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Hackathon Report Markdown
              </>
            )}
          </button>
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1440px] space-y-6 p-5">
        {/* Top KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase text-zinc-400">
              <span>Founder Time Saved</span>
              <Clock className="h-3.5 w-3.5 text-[#10B981]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[#10B981]">
              {metrics.savedHours} hrs{" "}
              <span className="text-sm font-medium">({metrics.pctSaved}%)</span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              {metrics.manualHours}h manual baseline vs {metrics.assistedMinutes}m ProofGate-assisted
            </p>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase text-zinc-400">
              <span>Total Runtime Cost</span>
              <Zap className="h-3.5 w-3.5 text-[#06B6D4]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-white">
              $0.00{" "}
              <span className="text-xs font-normal text-[#10B981]">
                Equal Access AI
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              {metrics.totalTokens.toLocaleString()} Groq tokens · avg{" "}
              {metrics.avgTokensPerQuestion} tok/question
            </p>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase text-zinc-400">
              <span>0-Token Short-Circuits</span>
              <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[#F59E0B]">
              {metrics.shortCircuitCount} skipped
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Stage 2 deterministic hybrid filter bypassed unnecessary LLM calls
            </p>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase text-zinc-400">
              <span>Human Checkpoints</span>
              <UserCheck className="h-3.5 w-3.5 text-[#06B6D4]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[#06B6D4]">
              {gate.resolvedGatedCount}/{gate.totalGatedCount}
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              {gate.isExportLocked
                ? `${gate.unresolvedGatedCount} gated items still locking export`
                : "100% of gated risks verified by founder"}
            </p>
          </div>
        </div>

        {/* Benchmark Visual Bar + Model / Frugality Breakdown */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Time-Saved Visual Benchmark */}
          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Manual RFP Triage vs. ProofGate Assisted Workflow
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Industry benchmark: security/engineering founders spend ~15 minutes per CAIQ question hunting docs, cross-checking SLAs, and formatting citations.
            </p>

            <div className="mt-5 space-y-4">
              <div>
                <div className="flex justify-between font-mono text-xs text-zinc-300">
                  <span>Manual Spreadsheet Triage ({items.length} × 15m)</span>
                  <span>{metrics.manualMinutes} min ({metrics.manualHours} hrs)</span>
                </div>
                <div className="mt-1.5 h-3 w-full rounded bg-[#27272A]">
                  <div className="h-3 w-full rounded bg-zinc-500" />
                </div>
              </div>

              <div>
                <div className="flex justify-between font-mono text-xs text-[#10B981]">
                  <span>
                    ProofGate Assisted (Agent {metrics.agentSeconds}s + Founder Review{" "}
                    {metrics.humanReviewSeconds}s)
                  </span>
                  <span>{metrics.assistedMinutes} min</span>
                </div>
                <div className="mt-1.5 h-3 w-full rounded bg-[#27272A]">
                  <div
                    className="h-3 rounded bg-[#10B981]"
                    style={{
                      width: `${Math.max(
                        3,
                        Math.min(
                          100,
                          (metrics.assistedMinutes /
                            Math.max(1, metrics.manualMinutes)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Open-Weight Model & Frugality Telemetry */}
          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                Frugality &amp; Open-Weight Model Distribution
              </h2>
              <Cpu className="h-4 w-4 text-zinc-400" />
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 font-mono text-xs">
              <div className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                <div className="text-[10px] text-zinc-500">PROMPT TOKENS</div>
                <div className="mt-1 text-sm font-semibold text-zinc-100">
                  {metrics.totalPrompt.toLocaleString()}
                </div>
              </div>
              <div className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                <div className="text-[10px] text-zinc-500">COMPLETION TOKENS</div>
                <div className="mt-1 text-sm font-semibold text-zinc-100">
                  {metrics.totalCompletion.toLocaleString()}
                </div>
              </div>
              <div className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                <div className="text-[10px] text-zinc-500">INGESTION LLM COST</div>
                <div className="mt-1 text-sm font-semibold text-[#10B981]">
                  0 tokens
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-1.5">
              <div className="font-mono text-[10px] uppercase text-zinc-500">
                Per-Question Model Routing
              </div>
              {metrics.modelDistribution.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  Run the audit in the Studio to populate live model telemetry.
                </p>
              ) : (
                metrics.modelDistribution.map(([model, count]) => (
                  <div
                    key={model}
                    className="flex items-center justify-between rounded border border-[#27272A] bg-[#09090B] px-3 py-1.5 font-mono text-xs"
                  >
                    <span className="text-zinc-200">{model}</span>
                    <span className="text-[#10B981]">{count} items</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Human Judgment Audit Log Table */}
        <div className="rounded-lg border border-[#27272A] bg-[#111114]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272A] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[#06B6D4]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-100">
                Human Judgment Audit Log (audit_decisions)
              </h2>
            </div>
            <span className="font-mono text-[11px] text-zinc-400">
              {decisions.length} explicit founder checkpoint decision(s) recorded
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#27272A] bg-[#09090B] font-mono text-[10px] uppercase text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5">Control</th>
                  <th className="px-4 py-2.5">Initial AI Status</th>
                  <th className="px-4 py-2.5">Founder Decision</th>
                  <th className="px-4 py-2.5">Founder Rationale</th>
                  <th className="px-4 py-2.5">Final Verified Response</th>
                  <th className="px-4 py-2.5">Policy Vault</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272A]">
                {decisions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs text-zinc-500"
                    >
                      No human checkpoint overrides logged yet. Resolve any{" "}
                      <code className="text-[#F59E0B]">PARTIAL</code>,{" "}
                      <code className="text-[#F43F5E]">UNSUPPORTED</code>, or{" "}
                      <code className="text-[#A855F7]">CONFLICTING</code> control in the Studio to inspect the audit trail here.
                    </td>
                  </tr>
                ) : (
                  decisions.map((dec) => {
                    const linkedItem = itemMap.get(dec.item_id);
                    return (
                      <tr key={dec.id} className="hover:bg-[#16161A]/60">
                        <td className="px-4 py-3 font-mono font-semibold text-zinc-100">
                          {linkedItem?.control_id ?? dec.item_id.slice(0, 8)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill agentStatus={dec.previous_agent_status} compact />
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            agentStatus={dec.previous_agent_status}
                            humanStatus={dec.decision_type}
                            compact
                          />
                          {dec.target_quarter && (
                            <span className="ml-1.5 font-mono text-[10px] text-[#F59E0B]">
                              ({dec.target_quarter})
                            </span>
                          )}
                        </td>
                        <td className="max-w-xs px-4 py-3 text-zinc-300">
                          {dec.rationale}
                        </td>
                        <td className="max-w-sm px-4 py-3 text-zinc-400">
                          {dec.final_answer}
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px]">
                          {dec.promoted_to_policy ? (
                            <span className="rounded border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 text-[#10B981]">
                              PROMOTED
                            </span>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Responsible AI, Guardrails & Limitations Section */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#10B981]">
              <ShieldCheck className="h-4 w-4" />
              Post-LLM Citation Verifier
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              LLMs never self-certify <code className="text-zinc-200">SUPPORTED</code> unchecked.{" "}
              <code className="text-zinc-200">lib/citation-verifier.ts</code> deterministically verifies that every{" "}
              <code className="text-zinc-200">chunk_id</code> belongs to the top-3 RRF set and that{" "}
              <code className="text-zinc-200">exact_quote</code> exists verbatim in the source policy. Ungrounded claims are automatically downgraded to{" "}
              <code className="text-[#F59E0B]">PARTIAL</code>.
            </p>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#06B6D4]">
              <Scale className="h-4 w-4" />
              Anti-Rubber-Stamp Architecture
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              False representations in enterprise security RFPs create contractual breach and fraud liability for founders. ProofGate enforces{" "}
              <code className="text-zinc-200">HTTP 409 Conflict</code> server-side on{" "}
              <code className="text-zinc-200">/api/audit/export</code> until 100% of partial, missing, or conflicting items receive individual rationale.
            </p>
          </div>

          <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4">
            <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#F59E0B]">
              <ShieldAlert className="h-4 w-4" />
              Known Limitations &amp; Scope
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              ProofGate audits written policy &amp; architecture markdown, not live cloud state. If an internal doc claims TLS 1.3 is enabled while an engineer misconfigured an ALB, document RAG cannot detect runtime drift without live cloud config probes — reinforcing why human accountability stays in the loop.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
