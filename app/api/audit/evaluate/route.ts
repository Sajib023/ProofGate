import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyCitationsAndEnforceGuardrail } from "@/lib/citation-verifier";
import {
  evaluateQuestionWithGroq,
  GroqConfigurationError,
} from "@/lib/groq";
import {
  getAuditItemById,
  getAuditRunById,
  saveAgentEvaluationForItem,
} from "@/lib/repository";
import { retrieveEvidenceForQuestion } from "@/lib/retrieval";

const EvaluateRequestSchema = z.object({
  item_id: z.string().min(1),
  preferred_model: z.string().optional(),
});

export async function POST(req: Request) {
  const startedAt = Date.now();

  try {
    const body = await req.json();
    const parsed = EvaluateRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "item_id is required." },
        { status: 400 }
      );
    }

    const item = await getAuditItemById(parsed.data.item_id);
    if (!item) {
      return NextResponse.json(
        { error: "Audit item not found." },
        { status: 404 }
      );
    }

    const run = await getAuditRunById(item.run_id);
    if (!run) {
      return NextResponse.json(
        { error: "Parent audit run not found." },
        { status: 404 }
      );
    }

    // Stage 2: Hybrid RRF Evidence Retrieval + Deterministic Short-Circuit (0 LLM Tokens)
    const retrieval = await retrieveEvidenceForQuestion({
      workspaceId: run.workspace_id,
      questionText: item.question_text,
      topK: 3,
    });

    if (retrieval.short_circuited) {
      const elapsed = Date.now() - startedAt;
      const saved = await saveAgentEvaluationForItem(item.id, {
        agent_status: "UNSUPPORTED",
        draft_answer:
          "Not currently supported or documented in internal security policies. Automated deterministic hybrid search found no substantiating control evidence in the Knowledge Vault.",
        confidence_score: 0.96,
        verified_claims: [],
        missing_evidence: [
          retrieval.short_circuit_reason ??
            "Zero lexical or vector evidence overlap in internal documentation.",
        ],
        citations: [],
        challenge_prompt: `No internal documentation matched "${item.control_id}" (${item.domain}). Will you confirm an existing unwritten practice, schedule this control on your roadmap, or transparently disclose the gap to the enterprise buyer?`,
        model_used: "deterministic-short-circuit",
        retrieval_mode: "short_circuit",
        prompt_tokens: 0,
        completion_tokens: 0,
        latency_ms: elapsed,
      });

      return NextResponse.json({
        item: saved.item,
        run: saved.run,
        short_circuited: true,
        guardrail_triggered: false,
        guardrail_notes: [],
        retrieved_chunks: retrieval.chunks,
      });
    }

    // Stage 3: Strict Grounded Claim Verification via Groq Open-Weight LLM
    const groqEval = await evaluateQuestionWithGroq({
      controlId: item.control_id,
      domain: item.domain,
      questionText: item.question_text,
      chunks: retrieval.chunks,
      preferredModel: parsed.data.preferred_model,
    });

    // Post-LLM Guardrail: Deterministic Citation & Substring Verifier
    const verified = verifyCitationsAndEnforceGuardrail(
      groqEval.verification,
      retrieval.chunks
    );

    const saved = await saveAgentEvaluationForItem(item.id, {
      agent_status: verified.status,
      draft_answer: verified.draft_answer,
      confidence_score: verified.confidence,
      verified_claims: verified.verified_claims,
      missing_evidence: verified.missing_evidence,
      citations: verified.citations,
      challenge_prompt: verified.founder_challenge_prompt,
      model_used: groqEval.model_used,
      retrieval_mode: retrieval.retrieval_mode,
      prompt_tokens: groqEval.prompt_tokens,
      completion_tokens: groqEval.completion_tokens,
      latency_ms: groqEval.latency_ms,
    });

    return NextResponse.json({
      item: saved.item,
      run: saved.run,
      short_circuited: false,
      guardrail_triggered: verified.guardrail_triggered,
      guardrail_notes: verified.guardrail_notes,
      retrieved_chunks: retrieval.chunks,
    });
  } catch (err) {
    if (err instanceof GroqConfigurationError) {
      return NextResponse.json(
        {
          error: err.message,
          code: "GROQ_API_KEY_MISSING",
        },
        { status: err.statusCode }
      );
    }

    const message =
      err instanceof Error ? err.message : "Question evaluation failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
