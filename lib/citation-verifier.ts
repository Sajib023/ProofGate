import type {
  AgentStatus,
  CitationItem,
  RetrievedChunk,
} from "@/lib/types";

export interface RawLlmCitation {
  chunk_id: string;
  doc_title: string;
  section_heading: string;
  exact_quote: string;
}

export interface RawLlmVerification {
  status: Exclude<AgentStatus, "PENDING">;
  confidence: number;
  draft_answer: string;
  verified_claims: string[];
  missing_evidence: string[];
  citations: RawLlmCitation[];
  founder_challenge_prompt?: string | null;
}

export interface VerifiedEvaluationResult {
  status: Exclude<AgentStatus, "PENDING">;
  confidence: number;
  draft_answer: string;
  verified_claims: string[];
  missing_evidence: string[];
  citations: CitationItem[];
  founder_challenge_prompt: string | null;
  guardrail_triggered: boolean;
  guardrail_notes: string[];
}

function normalizeForMatch(input: string): string {
  return input
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Locates the verbatim substring in `chunkContent` matching `candidateQuote`
 * modulo whitespace collapsing and typographic punctuation normalization.
 * Rejects fabricated, paraphrased, or trivially short (<12 chars) quotes.
 */
export function findGroundedSubstring(
  chunkContent: string,
  candidateQuote: string
): string | null {
  let cleanedQuote = candidateQuote.trim();
  // Strip outer quotation marks or ellipsis wrappers added by LLMs
  cleanedQuote = cleanedQuote
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/^\.{2,}\s*|\s*\.{2,}$/g, "")
    .trim();

  if (cleanedQuote.length < 12) {
    return null;
  }

  // Fast path: direct exact substring
  const directIdx = chunkContent.indexOf(cleanedQuote);
  if (directIdx !== -1) {
    return chunkContent.slice(directIdx, directIdx + cleanedQuote.length);
  }

  // Whitespace & case-normalized exact mapping back to original character offsets
  const normChunkChars: string[] = [];
  const origOffsets: number[] = [];
  let prevWasSpace = true;

  for (let i = 0; i < chunkContent.length; i++) {
    let ch = chunkContent[i];
    if (/[\u2018\u2019`]/.test(ch)) ch = "'";
    else if (/[\u201C\u201D]/.test(ch)) ch = '"';
    else if (/[\u2013\u2014]/.test(ch)) ch = "-";

    if (/\s/.test(ch)) {
      if (!prevWasSpace) {
        normChunkChars.push(" ");
        origOffsets.push(i);
        prevWasSpace = true;
      }
    } else {
      normChunkChars.push(ch.toLowerCase());
      origOffsets.push(i);
      prevWasSpace = false;
    }
  }

  // Trim trailing space if present
  if (normChunkChars[normChunkChars.length - 1] === " ") {
    normChunkChars.pop();
    origOffsets.pop();
  }

  const normChunk = normChunkChars.join("");
  const normQuote = normalizeForMatch(cleanedQuote);

  if (normQuote.length < 12) {
    return null;
  }

  const normIdx = normChunk.indexOf(normQuote);
  if (normIdx === -1) {
    return null;
  }

  const startOrig = origOffsets[normIdx];
  const lastNormPos = normIdx + normQuote.length - 1;
  const endOrig = (origOffsets[lastNormPos] ?? chunkContent.length - 1) + 1;

  return chunkContent.slice(startOrig, endOrig).trim();
}

/**
 * Deterministic Post-LLM Citation Verifier (Stage 3 Anti-Hallucination Guardrail):
 * 1. Verifies every returned `chunk_id` belongs to the retrieved top-3 set.
 * 2. Verifies every `exact_quote` is a grounded verbatim substring of that chunk.
 * 3. Replaces doc_title/section_heading with authoritative DB metadata.
 * 4. If LLM claims `SUPPORTED` with 0 valid citations, automatically downgrades
 *    status to `PARTIAL` and flags `"Citation verification failed"`.
 */
export function verifyCitationsAndEnforceGuardrail(
  raw: RawLlmVerification,
  retrievedChunks: RetrievedChunk[]
): VerifiedEvaluationResult {
  const chunkLookup = new Map<string, RetrievedChunk>();
  for (const chunk of retrievedChunks) {
    chunkLookup.set(chunk.id.trim().toLowerCase(), chunk);
  }

  const validCitations: CitationItem[] = [];
  const seenKeys = new Set<string>();
  const guardrailNotes: string[] = [];

  for (const candidate of raw.citations ?? []) {
    const normalizedId = String(candidate.chunk_id ?? "")
      .trim()
      .toLowerCase();
    const matchedChunk = chunkLookup.get(normalizedId);

    if (!matchedChunk) {
      guardrailNotes.push(
        `Rejected unretrieved chunk_id "${candidate.chunk_id}".`
      );
      continue;
    }

    const groundedQuote = findGroundedSubstring(
      matchedChunk.content,
      String(candidate.exact_quote ?? "")
    );

    if (!groundedQuote) {
      guardrailNotes.push(
        `Rejected ungrounded quote in ${matchedChunk.doc_title} (${matchedChunk.section_heading}).`
      );
      continue;
    }

    const dedupeKey = `${matchedChunk.id}::${groundedQuote.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    validCitations.push({
      chunk_id: matchedChunk.id,
      doc_title: matchedChunk.doc_title,
      section_heading: matchedChunk.section_heading,
      quote: groundedQuote,
      rrf_score: matchedChunk.rrf_score,
      fts_rank: matchedChunk.fts_rank,
      vector_rank: matchedChunk.vector_rank,
      fts_score: matchedChunk.fts_score,
      similarity_score: matchedChunk.similarity_score,
    });
  }

  let finalStatus = raw.status;
  let finalConfidence = Math.max(0, Math.min(1, Number(raw.confidence) || 0));
  const missingEvidence = [...(raw.missing_evidence ?? [])];
  let challengePrompt = raw.founder_challenge_prompt?.trim() || null;
  let guardrailTriggered = false;

  if (finalStatus === "SUPPORTED" && validCitations.length === 0) {
    finalStatus = "PARTIAL";
    finalConfidence = Math.min(finalConfidence, 0.42);
    guardrailTriggered = true;
    const flagMessage =
      "Citation verification failed: model claimed SUPPORTED without any verbatim quote grounded in retrieved policy chunks.";
    missingEvidence.unshift(flagMessage);
    guardrailNotes.push("Citation verification failed");

    if (!challengePrompt) {
      challengePrompt =
        "Citation verification failed — no verbatim policy excerpt could prove this claim. Can you provide the exact approved control detail or disclose this as a documentation gap?";
    }
  }

  if (finalStatus !== "SUPPORTED" && !challengePrompt) {
    challengePrompt =
      finalStatus === "CONFLICTING"
        ? "Your internal documents contain conflicting statements on this control. Which policy reflects production reality, and should the outdated document be superseded?"
        : "Your current documentation does not fully verify this enterprise requirement. Will you confirm an existing unwritten practice, schedule this control on the security roadmap, or transparently disclose the gap?";
  }

  return {
    status: finalStatus,
    confidence: Number(finalConfidence.toFixed(3)),
    draft_answer: raw.draft_answer.trim(),
    verified_claims: (raw.verified_claims ?? [])
      .map((c) => c.trim())
      .filter(Boolean),
    missing_evidence: missingEvidence.map((m) => m.trim()).filter(Boolean),
    citations: validCitations,
    founder_challenge_prompt:
      finalStatus === "SUPPORTED" ? null : challengePrompt,
    guardrail_triggered: guardrailTriggered,
    guardrail_notes: guardrailNotes,
  };
}
