import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  FileBarChart2,
  GitCompareArrows,
  ShieldCheck,
  ShieldX,
  UserCheck,
} from "lucide-react";
import type { AgentStatus, HumanStatus } from "@/lib/types";

export function StatusPill({
  agentStatus,
  humanStatus,
  compact = false,
}: {
  agentStatus: AgentStatus;
  humanStatus?: HumanStatus;
  compact?: boolean;
}) {
  const isHumanVerified = humanStatus && humanStatus !== "UNREVIEWED";

  if (isHumanVerified) {
    const labelMap: Record<Exclude<HumanStatus, "UNREVIEWED">, string> = {
      CONFIRMED: "HUMAN VERIFIED",
      ROADMAP: "ROADMAP COMMITTED",
      GAP_DISCLOSED: "GAP DISCLOSED",
      EDITED: "HUMAN EDITED",
    };

    return (
      <span
        className={`inline-flex items-center gap-1 rounded border border-[#06B6D4]/35 bg-[#06B6D4]/12 font-mono font-medium tracking-tight text-[#06B6D4] ${
          compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
        }`}
      >
        <UserCheck className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
        {compact ? "VERIFIED" : labelMap[humanStatus]}
      </span>
    );
  }

  switch (agentStatus) {
    case "SUPPORTED":
      return (
        <span
          className={`inline-flex items-center gap-1 rounded border border-[#10B981]/35 bg-[#10B981]/12 font-mono font-medium tracking-tight text-[#10B981] ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <CheckCircle2 className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          SUPPORTED
        </span>
      );
    case "PARTIAL":
      return (
        <span
          className={`inline-flex items-center gap-1 rounded border border-[#F59E0B]/35 bg-[#F59E0B]/12 font-mono font-medium tracking-tight text-[#F59E0B] ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <AlertTriangle className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          PARTIAL
        </span>
      );
    case "UNSUPPORTED":
      return (
        <span
          className={`inline-flex items-center gap-1 rounded border border-[#F43F5E]/35 bg-[#F43F5E]/12 font-mono font-medium tracking-tight text-[#F43F5E] ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <ShieldX className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          UNSUPPORTED
        </span>
      );
    case "CONFLICTING":
      return (
        <span
          className={`inline-flex items-center gap-1 rounded border border-[#A855F7]/40 bg-[#A855F7]/15 font-mono font-medium tracking-tight text-[#A855F7] ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <GitCompareArrows className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          CONFLICTING
        </span>
      );
    default:
      return (
        <span
          className={`inline-flex items-center gap-1 rounded border border-[#27272A] bg-[#18181B] font-mono font-medium tracking-tight text-zinc-400 ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <Clock className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          PENDING
        </span>
      );
  }
}

export function WorkspaceNavBar({
  workspaceId,
  workspaceName,
  isDemo,
  activeTab,
  docCount,
  unresolvedCount,
}: {
  workspaceId: string;
  workspaceName: string;
  isDemo: boolean;
  activeTab: "studio" | "knowledge" | "report";
  docCount?: number;
  unresolvedCount?: number;
}) {
  return (
    <header className="border-b border-[#27272A] bg-[#09090B]/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100 transition hover:text-white"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded border border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]">
              <ShieldCheck className="h-3.5 w-3.5" />
            </span>
            <span>ProofGate</span>
          </Link>
          <span className="text-zinc-600">/</span>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-zinc-200">
              {workspaceName}
            </span>
            {isDemo && (
              <span className="rounded border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                SYNTHETIC DEMO
              </span>
            )}
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-md border border-[#27272A] bg-[#111114] p-0.5">
          <Link
            href={`/workspace/${workspaceId}`}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
              activeTab === "studio"
                ? "bg-[#27272A] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Audit & Checkpoint Studio</span>
            {typeof unresolvedCount === "number" && unresolvedCount > 0 && (
              <span className="rounded bg-[#F59E0B]/20 px-1.5 py-0.2 font-mono text-[10px] text-[#F59E0B]">
                {unresolvedCount}
              </span>
            )}
          </Link>

          <Link
            href={`/workspace/${workspaceId}/knowledge`}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
              activeTab === "knowledge"
                ? "bg-[#27272A] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Knowledge Vault</span>
            {typeof docCount === "number" && (
              <span className="rounded bg-zinc-800 px-1.5 font-mono text-[10px] text-zinc-300">
                {docCount}
              </span>
            )}
          </Link>

          <Link
            href={`/workspace/${workspaceId}/report`}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
              activeTab === "report"
                ? "bg-[#27272A] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <FileBarChart2 className="h-3.5 w-3.5" />
            <span>Time-Saved & Responsible AI Report</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
