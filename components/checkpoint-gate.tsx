"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  BookmarkPlus,
  CalendarClock,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type { AuditItemRow, AuditRunRow, HumanStatus } from "@/lib/types";
import { isHumanResolved, requiresHumanGate } from "@/lib/types";

type GateDecisionType = Exclude<HumanStatus, "UNREVIEWED">;

const QUARTER_OPTIONS = [
  "Q2 2026",
  "Q3 2026",
  "Q4 2026",
  "Q1 2027",
  "Q2 2027",
];

function buildSuggestedAnswer(
  item: AuditItemRow,
  mode: GateDecisionType,
  quarter: string
): string {
  if (
    item.final_answer &&
    item.human_status === mode &&
    item.final_answer.trim().length > 0
  ) {
    return item.final_answer;
  }

  const baseVerified =
    item.verified_claims.length > 0
      ? `${item.verified_claims[0].replace(/\.$/, "")}. `
      : "";

  if (mode === "CONFIRMED") {
    return (
      item.draft_answer ||
      `${baseVerified}Confirmed by Kestrel Security Leadership: this control is enforced in production.`
    );
  }
  if (mode === "ROADMAP") {
    return `${baseVerified}The remaining control scope is formally scheduled on our Security Roadmap with target delivery in ${quarter}.`;
  }
  if (mode === "GAP_DISCLOSED") {
    return `Not Currently Supported. ${baseVerified}Compensating Control: strict least-privilege VPC/RBAC isolation and continuous monitoring mitigate residual risk.`;
  }
  return item.final_answer || item.draft_answer;
}

export function CheckpointGate({
  item,
  onDecisionSaved,
}: {
  item: AuditItemRow;
  onDecisionSaved: (payload: {
    item: AuditItemRow;
    run: AuditRunRow;
    promotedDocId: string | null;
  }) => void;
}) {
  const isGated = requiresHumanGate(item.agent_status);
  const alreadyResolved = isHumanResolved(item);

  const defaultMode: GateDecisionType =
    item.human_status !== "UNREVIEWED"
      ? item.human_status
      : item.agent_status === "UNSUPPORTED"
        ? "GAP_DISCLOSED"
        : item.agent_status === "PARTIAL"
          ? "ROADMAP"
          : item.agent_status === "CONFLICTING"
            ? "CONFIRMED"
            : "EDITED";

  const [decisionType, setDecisionType] =
    useState<GateDecisionType>(defaultMode);
  const [targetQuarter, setTargetQuarter] = useState<string>(
    item.target_quarter || "Q3 2026"
  );
  const [finalAnswer, setFinalAnswer] = useState<string>(() =>
    buildSuggestedAnswer(item, defaultMode, item.target_quarter || "Q3 2026")
  );
  const [rationale, setRationale] = useState<string>(
    item.human_rationale || ""
  );
  const [promoteToPolicy, setPromoteToPolicy] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const openedAtRef = useRef<number | null>(null);

  useEffect(() => {
    openedAtRef.current = Date.now();
  }, []);

  const handleModeChange = (mode: GateDecisionType) => {
    setDecisionType(mode);
    setFinalAnswer(buildSuggestedAnswer(item, mode, targetQuarter));
    setError(null);
  };

  const handleQuarterChange = (q: string) => {
    setTargetQuarter(q);
    if (decisionType === "ROADMAP") {
      setFinalAnswer(buildSuggestedAnswer(item, "ROADMAP", q));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedBanner(null);

    if (finalAnswer.trim().length < 10) {
      setError("Please provide a substantive audit response (at least 10 characters).");
      return;
    }
    if (rationale.trim().length < 8) {
      setError(
        "Founder rationale is required (at least 8 characters). Passive approval is disabled by design."
      );
      return;
    }

    setSubmitting(true);
    const nowMs = Date.now();
    const startMs = openedAtRef.current ?? nowMs - 15000;
    const elapsedSeconds = Math.max(
      4,
      Math.min(600, Math.round((nowMs - startMs) / 1000))
    );

    try {
      const res = await fetch("/api/audit/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: item.id,
          decision_type: decisionType,
          final_answer: finalAnswer.trim(),
          rationale: rationale.trim(),
          target_quarter: decisionType === "ROADMAP" ? targetQuarter : null,
          promote_to_policy: promoteToPolicy,
          review_duration_seconds: elapsedSeconds,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        item?: AuditItemRow;
        run?: AuditRunRow;
        promoted_doc_id?: string | null;
      };

      if (!res.ok || !data.item || !data.run) {
        throw new Error(data.error || "Failed to record founder checkpoint.");
      }

      onDecisionSaved({
        item: data.item,
        run: data.run,
        promotedDocId: data.promoted_doc_id ?? null,
      });

      setSavedBanner(
        data.promoted_doc_id
          ? "Decision logged & promoted to Knowledge Vault (99-founder-verified-policy-notes.md)."
          : "Founder checkpoint logged to immutable audit trail."
      );
      openedAtRef.current = Date.now();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision.");
    } finally {
      setSubmitting(false);
    }
  };

  if (item.agent_status === "PENDING") {
    return (
      <div className="rounded-lg border border-[#27272A] bg-[#111114] p-4 text-xs text-zinc-400">
        Run the Grounded Verifier on this item first so ProofGate can retrieve citations and surface any policy gaps or conflicts.
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`rounded-lg border p-4 ${
        isGated && !alreadyResolved
          ? "border-[#F59E0B]/45 bg-[#111114]"
          : "border-[#27272A] bg-[#111114]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert
            className={`h-4 w-4 ${
              alreadyResolved
                ? "text-[#06B6D4]"
                : isGated
                  ? "text-[#F59E0B]"
                  : "text-[#10B981]"
            }`}
          />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
            {isGated
              ? "Mandatory Founder Critical-Thinking Gate"
              : "Optional Founder Response Override"}
          </h3>
        </div>
        <span className="font-mono text-[10px] text-zinc-500">
          NO PASSIVE APPROVE-ALL · LOGGED TO audit_decisions
        </span>
      </div>

      {/* Challenge Prompt Callout */}
      {item.challenge_prompt && (
        <div className="mt-3 rounded border border-[#A855F7]/35 bg-[#A855F7]/10 p-3">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#A855F7]">
            <Sparkles className="h-3 w-3" />
            Adversarial Auditor Challenge
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-100">
            {item.challenge_prompt}
          </p>
        </div>
      )}

      {/* 3 Explicit Auditable Decision Modes */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => handleModeChange("CONFIRMED")}
          className={`flex flex-col items-start rounded border p-2.5 text-left transition ${
            decisionType === "CONFIRMED"
              ? "border-[#06B6D4] bg-[#06B6D4]/12 text-white"
              : "border-[#27272A] bg-[#09090B] text-zinc-400 hover:border-zinc-600"
          }`}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#06B6D4]" />
            Confirm & Clarify
          </span>
          <span className="mt-1 text-[11px] leading-snug text-zinc-400">
            Supply missing production fact or resolve doc conflict.
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleModeChange("ROADMAP")}
          className={`flex flex-col items-start rounded border p-2.5 text-left transition ${
            decisionType === "ROADMAP"
              ? "border-[#F59E0B] bg-[#F59E0B]/12 text-white"
              : "border-[#27272A] bg-[#09090B] text-zinc-400 hover:border-zinc-600"
          }`}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <CalendarClock className="h-3.5 w-3.5 text-[#F59E0B]" />
            Mark as Roadmap
          </span>
          <span className="mt-1 text-[11px] leading-snug text-zinc-400">
            Commit planned control with target delivery quarter.
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleModeChange("GAP_DISCLOSED")}
          className={`flex flex-col items-start rounded border p-2.5 text-left transition ${
            decisionType === "GAP_DISCLOSED"
              ? "border-[#F43F5E] bg-[#F43F5E]/12 text-white"
              : "border-[#27272A] bg-[#09090B] text-zinc-400 hover:border-zinc-600"
          }`}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <AlertOctagon className="h-3.5 w-3.5 text-[#F43F5E]" />
            Disclose Gap
          </span>
          <span className="mt-1 text-[11px] leading-snug text-zinc-400">
            Honest &ldquo;Not Supported&rdquo; + compensating control.
          </span>
        </button>
      </div>

      {decisionType === "ROADMAP" && (
        <div className="mt-3">
          <label className="block font-mono text-[11px] text-zinc-300">
            Target Delivery Quarter <span className="text-[#F59E0B]">*</span>
          </label>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {QUARTER_OPTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleQuarterChange(q)}
                className={`rounded border px-2.5 py-1 font-mono text-xs transition ${
                  targetQuarter === q
                    ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]"
                    : "border-[#27272A] bg-[#09090B] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3">
        <label
          htmlFor="final-answer-input"
          className="block font-mono text-[11px] text-zinc-300"
        >
          Final External Audit Response (Exported to Buyer){" "}
          <span className="text-[#F43F5E]">*</span>
        </label>
        <textarea
          id="final-answer-input"
          rows={3}
          value={finalAnswer}
          onChange={(e) => setFinalAnswer(e.target.value)}
          placeholder="Write the exact verified response to include in the customer RFP..."
          className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-[#06B6D4] focus:outline-none"
        />
      </div>

      <div className="mt-3">
        <label
          htmlFor="founder-rationale-input"
          className="block font-mono text-[11px] text-zinc-300"
        >
          Internal Audit Rationale (Why is this claim accurate / acceptable?){" "}
          <span className="text-[#F43F5E]">*</span>
        </label>
        <input
          id="founder-rationale-input"
          type="text"
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="e.g., Verified AWS S3 lifecycle rule in Terraform is 90 days; privacy doc 30d copy was outdated."
          className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#06B6D4] focus:outline-none"
        />
      </div>

      {/* Bonus Feature: Save decision as new internal Policy Note */}
      <label className="mt-3 flex cursor-pointer items-start gap-2 rounded border border-[#27272A] bg-[#09090B] p-2.5">
        <input
          type="checkbox"
          checked={promoteToPolicy}
          onChange={(e) => setPromoteToPolicy(e.target.checked)}
          className="mt-0.5 h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-900 accent-[#06B6D4]"
        />
        <span className="text-xs text-zinc-300">
          <span className="inline-flex items-center gap-1 font-medium text-zinc-100">
            <BookmarkPlus className="h-3.5 w-3.5 text-[#06B6D4]" />
            Save decision as new internal Policy Note
          </span>{" "}
          <span className="block text-[11px] text-zinc-500">
            Appends this verified answer to{" "}
            <code className="text-zinc-400">
              99-founder-verified-policy-notes.md
            </code>{" "}
            and re-indexes chunks so future questionnaires inherit it automatically.
          </span>
        </span>
      </label>

      {error && (
        <div className="mt-3 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F43F5E]">
          {error}
        </div>
      )}

      {savedBanner && (
        <div className="mt-3 rounded border border-[#06B6D4]/40 bg-[#06B6D4]/10 px-3 py-2 text-xs text-[#06B6D4]">
          {savedBanner}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-zinc-500">
          {alreadyResolved && item.reviewed_at
            ? `Last reviewed: ${new Date(item.reviewed_at).toLocaleTimeString()}`
            : "Requires human sign-off to unlock export"}
        </span>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded bg-[#06B6D4] px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-[#06B6D4]/90 disabled:opacity-50"
        >
          {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {alreadyResolved
            ? "Update Checkpoint Decision"
            : "Commit Founder Decision"}
        </button>
      </div>
    </form>
  );
}
