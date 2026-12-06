import { embedSingleText } from "./embeddings.ts";
import { matchDocChunksHybrid } from "./repository.ts";
import type { RetrievalMode, RetrievedChunk } from "./types.ts";

/**
 * Generic questionnaire framing words that appear in virtually every CAIQ/RFP item
 * and every security policy document — excluded when checking distinctive domain overlap
 * for the Stage 2 Deterministic Short-Circuit.
 */
const GENERIC_QUESTIONNAIRE_TERMS = new Set([
  "does", "your", "organization", "company", "vendor", "provider", "have", "has",
  "maintain", "maintains", "provide", "provides", "support", "supports", "ensure",
  "implement", "implemented", "enforce", "enforced", "documented", "formal",
  "current", "written", "policy", "policies", "procedure", "procedures", "process",
  "program", "controls", "control", "security", "system", "systems", "customer",
  "customers", "enterprise", "data", "all", "any", "are", "with", "within",
  "from", "that", "this", "what", "which", "whether", "under", "available",
  "across", "least", "prior", "every", "conducted", "hold", "offer", "publish",
  "independent", "report", "reports", "type",
]);

function normalizeTokenRoot(word: string): string {
  if (word.length <= 4) return word;
  return word.replace(/(?:ing|ed|es|s)$/, "");
}

export function extractDistinctiveDomainTerms(questionText: string): string[] {
  const rawTokens = questionText
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 3 && !GENERIC_QUESTIONNAIRE_TERMS.has(t));

  return Array.from(new Set(rawTokens));
}

export function countDistinctiveTermMatches(
  distinctiveTerms: string[],
  chunks: RetrievedChunk[]
): number {
  if (distinctiveTerms.length === 0 || chunks.length === 0) return 0;

  const combinedCorpus = chunks
    .map((c) => `${c.section_heading} ${c.content}`.toLowerCase())
    .join(" ");

  const rawWords = combinedCorpus
    .replace(/[^a-z0-9-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => w.length >= 3);

  const corpusTokens = new Set(rawWords);
  const corpusRoots = new Set(rawWords.map(normalizeTokenRoot));

  let matches = 0;
  for (const term of distinctiveTerms) {
    if (
      corpusTokens.has(term) ||
      corpusRoots.has(normalizeTokenRoot(term))
    ) {
      matches++;
    }
  }
  return matches;
}

export interface Stage2RetrievalResult {
  chunks: RetrievedChunk[];
  retrieval_mode: RetrievalMode;
  short_circuited: boolean;
  distinctive_terms: string[];
  matched_term_count: number;
  short_circuit_reason?: string;
}

/**
 * Stage 2 — Hybrid Evidence Retrieval + Deterministic Short-Circuit (0 LLM Tokens)
 * 1. Optionally embeds the question via Supabase Edge Function `gte-small`.
 * 2. Executes `match_doc_chunks_hybrid` (RRF over FTS + Vector/Trigram) for top 3 chunks.
 * 3. Deterministic Short-Circuit: if zero chunks match OR top chunk falls below
 *    lexical/semantic overlap thresholds (0 distinctive domain keywords matched and
 *    low similarity), skips the Groq LLM call completely (`0` tokens spent).
 */
export async function retrieveEvidenceForQuestion(params: {
  workspaceId: string;
  questionText: string;
  topK?: number;
}): Promise<Stage2RetrievalResult> {
  const topK = params.topK ?? 3;
  const distinctiveTerms = extractDistinctiveDomainTerms(params.questionText);

  const retrievalQuery =
    distinctiveTerms.length >= 2
      ? distinctiveTerms.join(" ")
      : params.questionText;

  const queryEmbedding = await embedSingleText(params.questionText);
  const chunks = await matchDocChunksHybrid({
    workspaceId: params.workspaceId,
    queryText: retrievalQuery,
    queryEmbedding,
    matchCount: topK,
    rrfK: 50,
  });

  if (chunks.length === 0) {
    return {
      chunks: [],
      retrieval_mode: "short_circuit",
      short_circuited: true,
      distinctive_terms: distinctiveTerms,
      matched_term_count: 0,
      short_circuit_reason:
        "Deterministic short-circuit (0 LLM tokens): zero lexical or semantic evidence chunks matched in the workspace Knowledge Vault.",
    };
  }

  const topChunk = chunks[0];
  const matchedTermCount = countDistinctiveTermMatches(distinctiveTerms, chunks);
  const termOverlapRatio =
    distinctiveTerms.length > 0
      ? matchedTermCount / distinctiveTerms.length
      : 0;

  const isHybrid = topChunk.retrieval_mode === "hybrid_rrf";

  const belowHybridThreshold =
    isHybrid &&
    (matchedTermCount === 0 ||
      (distinctiveTerms.length >= 6 &&
        matchedTermCount <= 1 &&
        termOverlapRatio < 0.18)) &&
    topChunk.similarity_score < 0.48;

  const belowFtsThreshold =
    !isHybrid &&
    (matchedTermCount === 0 ||
      (distinctiveTerms.length >= 6 &&
        matchedTermCount <= 1 &&
        termOverlapRatio < 0.18 &&
        topChunk.similarity_score < 0.18));

  if (belowHybridThreshold || belowFtsThreshold) {
    return {
      chunks,
      retrieval_mode: "short_circuit",
      short_circuited: true,
      distinctive_terms: distinctiveTerms,
      matched_term_count: matchedTermCount,
      short_circuit_reason: `Deterministic short-circuit (0 LLM tokens): retrieved chunks lacked domain overlap for [${distinctiveTerms.slice(0, 6).join(", ")}] (top RRF=${topChunk.rrf_score.toFixed(4)}).`,
    };
  }

  return {
    chunks,
    retrieval_mode: topChunk.retrieval_mode,
    short_circuited: false,
    distinctive_terms: distinctiveTerms,
    matched_term_count: matchedTermCount,
  };
}
