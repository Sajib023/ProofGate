import Papa from "papaparse";
import type {
  AuditDecisionRow,
  AuditItemRow,
  AuditRunRow,
  ExportGateSummary,
  WorkspaceRow,
} from "./types.ts";
import { computeExportGateSummary, isHumanResolved } from "./types.ts";

export interface ExportLockedPayload {
  error: "EXPORT_GATE_LOCKED";
  message: string;
  unresolved_gated_count: number;
  pending_count: number;
  total_gated_count: number;
  resolved_gated_count: number;
  summary: ExportGateSummary;
}

export type ExportCheckResult =
  | {
      ok: false;
      status: 409;
      payload: ExportLockedPayload;
    }
  | {
      ok: true;
      status: 200;
      contentType: string;
      filename: string;
      body: string;
    };

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "proofgate-audit"
  );
}

/**
 * Enforces hard server-side Export Gate:
 * Returns HTTP 409 Conflict if ANY item is PENDING or if ANY PARTIAL / UNSUPPORTED / CONFLICTING
 * item has not been explicitly resolved by a human founder checkpoint decision.
 */
export function buildGatedExportResult(params: {
  workspace: WorkspaceRow;
  run: AuditRunRow;
  items: AuditItemRow[];
  decisions: AuditDecisionRow[];
  format: "csv" | "markdown";
}): ExportCheckResult {
  const summary = computeExportGateSummary(params.items);

  if (summary.isExportLocked) {
    return {
      ok: false,
      status: 409,
      payload: {
        error: "EXPORT_GATE_LOCKED",
        message:
          summary.lockReason ??
          `${summary.unresolvedGatedCount} gated items require founder judgment before export.`,
        unresolved_gated_count: summary.unresolvedGatedCount,
        pending_count: summary.pendingCount,
        total_gated_count: summary.totalGatedCount,
        resolved_gated_count: summary.resolvedGatedCount,
        summary,
      },
    };
  }

  const baseSlug = slugify(`${params.workspace.name}-${params.run.name}`);

  if (params.format === "csv") {
    const csvRows = params.items.map((item) => {
      const humanReviewed = isHumanResolved(item);
      const effectiveAnswer =
        (humanReviewed ? item.final_answer : item.final_answer || item.draft_answer) ??
        item.draft_answer;

      const formattedCitations = (item.citations ?? [])
        .map(
          (c) =>
            `[${c.doc_title} § ${c.section_heading}] "${c.quote}"`
        )
        .join(" | ");

      return {
        control_id: item.control_id,
        domain: item.domain,
        question: item.question_text,
        final_answer: effectiveAnswer,
        evidence_status: item.agent_status,
        citations: formattedCitations,
        human_reviewed: humanReviewed ? "true" : "false",
        human_decision_type: humanReviewed ? item.human_status : "AUTO_SUPPORTED",
        reviewed_at: item.reviewed_at ?? "",
      };
    });

    const csvString = Papa.unparse(csvRows, {
      columns: [
        "control_id",
        "domain",
        "question",
        "final_answer",
        "evidence_status",
        "citations",
        "human_reviewed",
        "human_decision_type",
        "reviewed_at",
      ],
    });

    return {
      ok: true,
      status: 200,
      contentType: "text/csv; charset=utf-8",
      filename: `${baseSlug}-verified.csv`,
      body: csvString,
    };
  }

  // Markdown Compliance Dossier
  const totalTokens =
    params.run.total_prompt_tokens + params.run.total_completion_tokens;
  const shortCircuits = params.items.filter(
    (i) => i.retrieval_mode === "short_circuit"
  ).length;

  const lines: string[] = [
    `# ProofGate Verified Security Compliance Dossier`,
    ``,
    `- **Organization:** ${params.workspace.name}`,
    `- **Assessment Run:** ${params.run.name} (\`${params.run.source_filename}\`)`,
    `- **Exported At (UTC):** ${new Date().toISOString()}`,
    `- **Verification Gate Status:** UNLOCKED — 100% of gated items reviewed by human founder`,
    `- **Evidence Summary:** ${summary.supportedCount} Supported · ${summary.partialCount} Partial (Resolved) · ${summary.unsupportedCount} Unsupported (Resolved) · ${summary.conflictingCount} Conflicting (Resolved)`,
    `- **Equal Access AI Telemetry:** ${totalTokens.toLocaleString()} Groq open-weight tokens · ${shortCircuits} deterministic 0-token short-circuits · $0.00 API cost`,
    ``,
    `---`,
    ``,
    `## 1. Human Founder Checkpoint Decisions (${params.decisions.length})`,
    ``,
  ];

  if (params.decisions.length === 0) {
    lines.push(`_All controls were directly supported by verbatim citations._`, ``);
  } else {
    lines.push(
      `| Control ID | Initial AI Status | Founder Decision | Target Quarter | Rationale | Timestamp |`,
      `| :--- | :--- | :--- | :--- | :--- | :--- |`
    );
    const itemMap = new Map(params.items.map((i) => [i.id, i]));
    for (const dec of params.decisions) {
      const item = itemMap.get(dec.item_id);
      const cid = item?.control_id ?? dec.item_id.slice(0, 8);
      const cleanRationale = dec.rationale.replace(/\|/g, "\\|").replace(/\n+/g, " ");
      lines.push(
        `| \`${cid}\` | \`${dec.previous_agent_status}\` | **${dec.decision_type}** | ${dec.target_quarter ?? "—"} | ${cleanRationale} | ${dec.created_at} |`
      );
    }
    lines.push(``);
  }

  lines.push(`---`, ``, `## 2. Control-by-Control Verified Responses`, ``);

  for (const item of params.items) {
    const humanReviewed = isHumanResolved(item);
    const answer =
      (humanReviewed ? item.final_answer : item.final_answer || item.draft_answer) ??
      item.draft_answer;

    lines.push(
      `### ${item.control_id} — ${item.domain}`,
      `**Question:** ${item.question_text}`,
      ``,
      `- **Agent Evidence Status:** \`${item.agent_status}\` (Confidence: ${Math.round(item.confidence_score * 100)}%)`,
      `- **Human Checkpoint Status:** \`${humanReviewed ? item.human_status : "AUTO_SUPPORTED (Citation Verified)"}\`${item.target_quarter ? ` (Target: ${item.target_quarter})` : ""}`,
      ``,
      `**Verified Response:**`,
      `> ${answer.replace(/\n/g, "\n> ")}`,
      ``
    );

    if (humanReviewed && item.human_rationale) {
      lines.push(`**Founder Audit Rationale:** ${item.human_rationale}`, ``);
    }

    if (item.citations && item.citations.length > 0) {
      lines.push(`**Verbatim Internal Policy Citations:**`);
      for (const cit of item.citations) {
        lines.push(
          `- **\`${cit.doc_title}\` (${cit.section_heading})** — _"${cit.quote}"_ \`[RRF: ${cit.rrf_score.toFixed(4)}]\``
        );
      }
      lines.push(``);
    }
  }

  return {
    ok: true,
    status: 200,
    contentType: "text/markdown; charset=utf-8",
    filename: `${baseSlug}-compliance-dossier.md`,
    body: lines.join("\n"),
  };
}
