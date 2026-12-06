export type DocCategory =
  | "security_policy"
  | "architecture"
  | "privacy"
  | "subprocessors";

export type AgentStatus =
  | "PENDING"
  | "SUPPORTED"
  | "PARTIAL"
  | "UNSUPPORTED"
  | "CONFLICTING";

export type HumanStatus =
  | "UNREVIEWED"
  | "CONFIRMED"
  | "ROADMAP"
  | "GAP_DISCLOSED"
  | "EDITED";

export type AuditRunStatus =
  | "draft"
  | "running"
  | "needs_review"
  | "ready_to_export";

export type RetrievalMode = "hybrid_rrf" | "fts_only" | "short_circuit";

export interface WorkspaceRow {
  id: string;
  name: string;
  company_profile: string;
  is_demo: boolean;
  created_at: string;
}

export interface KnowledgeDocRow {
  id: string;
  workspace_id: string;
  title: string;
  category: DocCategory;
  raw_markdown: string;
  content_hash: string;
  created_at: string;
}

export interface DocChunkRow {
  id: string;
  doc_id: string;
  workspace_id: string;
  doc_title: string;
  section_heading: string;
  content: string;
  token_estimate: number;
  embedding: number[] | null;
}

export interface KnowledgeDocWithStats extends KnowledgeDocRow {
  chunk_count: number;
  embedded_chunk_count: number;
  total_tokens_estimate: number;
}

export interface RetrievedChunk {
  id: string;
  doc_id: string;
  doc_title: string;
  section_heading: string;
  content: string;
  token_estimate: number;
  fts_rank: number | null;
  fts_score: number;
  vector_rank: number | null;
  similarity_score: number;
  rrf_score: number;
  retrieval_mode: "hybrid_rrf" | "fts_only";
}

export interface CitationItem {
  chunk_id: string;
  doc_title: string;
  section_heading: string;
  quote: string;
  rrf_score: number;
  fts_rank?: number | null;
  vector_rank?: number | null;
  fts_score?: number;
  similarity_score?: number;
}

export interface AuditRunRow {
  id: string;
  workspace_id: string;
  name: string;
  source_filename: string;
  status: AuditRunStatus;
  total_questions: number;
  supported_count: number;
  partial_count: number;
  unsupported_count: number;
  conflicting_count: number;
  resolved_human_count: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  manual_baseline_minutes: number;
  actual_review_seconds: number;
  created_at: string;
}

export interface AuditItemRow {
  id: string;
  run_id: string;
  sort_order: number;
  control_id: string;
  domain: string;
  question_text: string;
  agent_status: AgentStatus;
  draft_answer: string;
  confidence_score: number;
  verified_claims: string[];
  missing_evidence: string[];
  citations: CitationItem[];
  challenge_prompt: string | null;
  human_status: HumanStatus;
  final_answer: string | null;
  human_rationale: string | null;
  target_quarter: string | null;
  reviewed_at: string | null;
  model_used: string | null;
  retrieval_mode: RetrievalMode | null;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  created_at?: string;
}

export interface AuditDecisionRow {
  id: string;
  run_id: string;
  item_id: string;
  workspace_id: string;
  previous_agent_status: AgentStatus;
  decision_type: Exclude<HumanStatus, "UNREVIEWED">;
  final_answer: string;
  rationale: string;
  target_quarter: string | null;
  promoted_to_policy: boolean;
  promoted_doc_id: string | null;
  review_duration_seconds: number;
  created_at: string;
}

export interface ExportGateSummary {
  totalQuestions: number;
  pendingCount: number;
  supportedCount: number;
  partialCount: number;
  unsupportedCount: number;
  conflictingCount: number;
  totalGatedCount: number;
  resolvedGatedCount: number;
  unresolvedGatedCount: number;
  humanVerifiedTotalCount: number;
  isExportLocked: boolean;
  lockReason: string | null;
}

export function requiresHumanGate(status: AgentStatus): boolean {
  return (
    status === "PARTIAL" ||
    status === "UNSUPPORTED" ||
    status === "CONFLICTING"
  );
}

export function isHumanResolved(item: Pick<
  AuditItemRow,
  "human_status" | "final_answer" | "human_rationale"
>): boolean {
  return (
    item.human_status !== "UNREVIEWED" &&
    Boolean(item.final_answer && item.final_answer.trim().length > 0) &&
    Boolean(item.human_rationale && item.human_rationale.trim().length > 0)
  );
}

export function computeExportGateSummary(
  items: AuditItemRow[]
): ExportGateSummary {
  let pendingCount = 0;
  let supportedCount = 0;
  let partialCount = 0;
  let unsupportedCount = 0;
  let conflictingCount = 0;
  let totalGatedCount = 0;
  let resolvedGatedCount = 0;
  let humanVerifiedTotalCount = 0;

  for (const item of items) {
    if (item.agent_status === "PENDING") pendingCount++;
    else if (item.agent_status === "SUPPORTED") supportedCount++;
    else if (item.agent_status === "PARTIAL") partialCount++;
    else if (item.agent_status === "UNSUPPORTED") unsupportedCount++;
    else if (item.agent_status === "CONFLICTING") conflictingCount++;

    const resolved = isHumanResolved(item);
    if (resolved) {
      humanVerifiedTotalCount++;
    }

    if (requiresHumanGate(item.agent_status)) {
      totalGatedCount++;
      if (resolved) {
        resolvedGatedCount++;
      }
    }
  }

  const unresolvedGatedCount = totalGatedCount - resolvedGatedCount;
  const isExportLocked =
    items.length === 0 || pendingCount > 0 || unresolvedGatedCount > 0;

  let lockReason: string | null = null;
  if (items.length === 0) {
    lockReason = "No questionnaire items loaded in this audit run.";
  } else if (pendingCount > 0) {
    lockReason = `${pendingCount} question${pendingCount === 1 ? "" : "s"} awaiting agent verification (${unresolvedGatedCount} gated so far).`;
  } else if (unresolvedGatedCount > 0) {
    lockReason = `${unresolvedGatedCount} gated item${unresolvedGatedCount === 1 ? " requires" : "s require"} founder judgment before export.`;
  }

  return {
    totalQuestions: items.length,
    pendingCount,
    supportedCount,
    partialCount,
    unsupportedCount,
    conflictingCount,
    totalGatedCount,
    resolvedGatedCount,
    unresolvedGatedCount,
    humanVerifiedTotalCount,
    isExportLocked,
    lockReason,
  };
}

export function getRiskSortPriority(item: AuditItemRow): number {
  const resolved = isHumanResolved(item);
  if (!resolved) {
    if (item.agent_status === "CONFLICTING") return 0;
    if (item.agent_status === "UNSUPPORTED") return 1;
    if (item.agent_status === "PARTIAL") return 2;
    if (item.agent_status === "PENDING") return 3;
  }
  if (requiresHumanGate(item.agent_status) && resolved) return 4;
  if (item.agent_status === "SUPPORTED") return 5;
  return 6;
}
