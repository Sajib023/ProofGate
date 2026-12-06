import Groq from "groq-sdk";
import { z } from "zod";
import type { RawLlmVerification } from "@/lib/citation-verifier";
import type { RetrievedChunk } from "@/lib/types";

export class GroqConfigurationError extends Error {
  public readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = "GroqConfigurationError";
  }
}

export const ALLOWED_OPEN_WEIGHT_MODELS = [
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
] as const;

export const LlmCitationSchema = z.object({
  chunk_id: z.string(),
  doc_title: z.string().default(""),
  section_heading: z.string().default(""),
  exact_quote: z.string(),
});

export const LlmVerificationSchema = z.object({
  status: z.enum(["SUPPORTED", "PARTIAL", "UNSUPPORTED", "CONFLICTING"]),
  confidence: z.coerce.number().min(0).max(1).default(0.5),
  draft_answer: z.string().min(1),
  verified_claims: z.array(z.string()).default([]),
  missing_evidence: z.array(z.string()).default([]),
  citations: z.array(LlmCitationSchema).default([]),
  founder_challenge_prompt: z.string().nullable().optional(),
});

export interface GroqEvaluationMetrics {
  verification: RawLlmVerification;
  model_used: string;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  fallback_count: number;
}

export function isGroqConfigured(): boolean {
  const key = process.env.GROQ_API_KEY?.trim();
  return Boolean(key && key.length > 10);
}

function truncateWords(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/);
  if (words.length <= maxWords) return text.trim();
  return words.slice(0, maxWords).join(" ");
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences or leading commentary if any
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Model output did not contain a valid JSON object.");
  }
}

function buildFallbackChain(preferredModel?: string): string[] {
  const primary =
    preferredModel?.trim() ||
    process.env.GROQ_PRIMARY_MODEL?.trim() ||
    "openai/gpt-oss-20b";
  const fallback1 =
    process.env.GROQ_FALLBACK_MODEL?.trim() || "openai/gpt-oss-120b";
  const fallback2 = "qwen/qwen3.8-27b";

  const chain: string[] = [];
  for (const candidate of [primary, fallback1, fallback2]) {
    if (!chain.includes(candidate)) {
      chain.push(candidate);
    }
  }
  return chain;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitOrTransient(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const maybeStatus = (err as { status?: number }).status;
  if (
    maybeStatus === 429 ||
    maybeStatus === 500 ||
    maybeStatus === 502 ||
    maybeStatus === 503 ||
    maybeStatus === 529
  ) {
    return true;
  }
  const msg = String((err as { message?: string }).message ?? "").toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("rate_limit") ||
    msg.includes("tokens per minute") ||
    msg.includes("over capacity")
  );
}

const SYSTEM_PROMPT = `You are ProofGate, a strict, adversarial enterprise security compliance auditor.
Evaluate ONE security questionnaire item using ONLY the provided internal evidence chunks.

STRICT CLASSIFICATION RULES:
- "SUPPORTED": EVERY sub-requirement in the question is explicitly proven by the chunks. You MUST include >=1 verbatim quote in "citations".
- "PARTIAL": At least one aspect is proven, BUT any sub-requirement asked in the question (e.g., rotation cadence, RPO/RTO test frequency, quarterly review cadence, offboarding SLA, 1-year archive, SAST/SBOM) is missing or undocumented. Never assume unwritten practices.
- "CONFLICTING": Retrieved chunks directly contradict each other (e.g., 90-day vs 30-day retention, or US-only hosting vs EU residency). Cite BOTH conflicting quotes.
- "UNSUPPORTED": Retrieved chunks do not substantiate the control, report, or certification asked (e.g., SOC 2 Type II, ISO 27001, pen-test, bug bounty).

CITATION RULE:
- "chunk_id" MUST be copied verbatim from one of the provided chunks.
- "exact_quote" MUST be an exact, character-for-character contiguous substring (15-45 words) copied directly from that chunk's text. Do NOT paraphrase or use "...".

Return ONLY a JSON object matching this exact schema:
{
  "status": "SUPPORTED" | "PARTIAL" | "UNSUPPORTED" | "CONFLICTING",
  "confidence": 0.0 to 1.0,
  "draft_answer": "Concise, audit-ready answer grounded strictly in evidence. Explicitly note omissions or conflicts.",
  "verified_claims": ["Short bullet of fact proven by chunks"],
  "missing_evidence": ["Specific sub-requirement missing or conflicting"],
  "citations": [{"chunk_id": "exact uuid", "doc_title": "title", "section_heading": "heading", "exact_quote": "verbatim substring"}],
  "founder_challenge_prompt": "One sharp critical-thinking question forcing a real founder risk/policy decision (REQUIRED whenever status != SUPPORTED, null if SUPPORTED)"
}`;

/**
 * Stage 3 — Frugal Grounded Claim Verifier (Groq Free Tier + Open-Weight Fallback Chain)
 * Token budget: Question + Top 3 chunks (~220 words max each => <900 input tokens).
 */
export async function evaluateQuestionWithGroq(params: {
  controlId: string;
  domain: string;
  questionText: string;
  chunks: RetrievedChunk[];
  preferredModel?: string;
}): Promise<GroqEvaluationMetrics> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new GroqConfigurationError(
      "GROQ_API_KEY is missing. Add a free-tier Groq API key (https://console.groq.com) in .env.local to run live open-weight verification."
    );
  }

  const groq = new Groq({ apiKey });
  const models = buildFallbackChain(params.preferredModel);

  // Enforce strict ~900 input token budget across top 3 chunks
  const topChunks = params.chunks.slice(0, 3);
  const evidenceBlock = topChunks
    .map(
      (c, idx) =>
        `[CHUNK ${idx + 1}]\nchunk_id: ${c.id}\ndoc_title: ${c.doc_title}\nsection_heading: ${c.section_heading}\ncontent:\n${truncateWords(c.content, 215)}`
    )
    .join("\n\n---\n\n");

  const userPrompt = `CONTROL ID: ${params.controlId}
DOMAIN: ${params.domain}
QUESTION: ${params.questionText}

RETRIEVED INTERNAL EVIDENCE CHUNKS (${topChunks.length}):
${evidenceBlock}

Return the strict JSON evaluation now.`;

  const startTime = Date.now();
  let lastError: unknown = null;

  for (let modelIdx = 0; modelIdx < models.length; modelIdx++) {
    const model = models[modelIdx];
    const isReasoningGptOss = model.startsWith("openai/gpt-oss");

    // Allow 1 quick backoff retry on 429 before stepping to next open-weight fallback model
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const completion = await groq.chat.completions.create(
          isReasoningGptOss
            ? {
                model,
                messages: [
                  { role: "system", content: SYSTEM_PROMPT },
                  { role: "user", content: userPrompt },
                ],
                temperature: 0.1,
                max_completion_tokens: 900, // Accommodates low-effort reasoning + <=450 JSON output tokens
                reasoning_effort: "low",
                response_format: { type: "json_object" },
              }
            : {
                model,
                messages: [
                  { role: "system", content: SYSTEM_PROMPT },
                  { role: "user", content: userPrompt },
                ],
                temperature: 0.1,
                max_tokens: 450,
                response_format: { type: "json_object" },
              }
        );
        const rawContent = completion.choices[0]?.message?.content ?? "";
        const parsedJson = extractJsonObject(rawContent);
        const validated = LlmVerificationSchema.parse(parsedJson);

        const latencyMs = Date.now() - startTime;
        const promptTokens = completion.usage?.prompt_tokens ?? 0;
        const completionTokens = completion.usage?.completion_tokens ?? 0;

        return {
          verification: {
            status: validated.status,
            confidence: validated.confidence,
            draft_answer: validated.draft_answer,
            verified_claims: validated.verified_claims,
            missing_evidence: validated.missing_evidence,
            citations: validated.citations,
            founder_challenge_prompt:
              validated.founder_challenge_prompt ?? null,
          },
          model_used: model,
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          latency_ms: latencyMs,
          fallback_count: modelIdx,
        };
      } catch (err) {
        lastError = err;
        if (isRateLimitOrTransient(err) && attempt === 0) {
          // Frugal jittered backoff before fallback
          await sleep(1100 + Math.floor(Math.random() * 500));
          continue;
        }
        // Advance immediately to next model in fallback chain
        break;
      }
    }
  }

  const errMsg =
    lastError instanceof Error
      ? lastError.message
      : "All Groq open-weight models in fallback chain failed.";
  throw new Error(`Groq verification failed after fallback chain: ${errMsg}`);
}
