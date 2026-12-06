import { NextResponse } from "next/server";
import { z } from "zod";
import { chunkMarkdownDocument, computeContentHash } from "@/lib/chunker";
import { embedTextBatch } from "@/lib/embeddings";
import {
  getAuditItemById,
  getAuditRunById,
  listKnowledgeDocsWithStats,
  saveHumanCheckpointDecision,
  upsertKnowledgeDocAndChunks,
} from "@/lib/repository";

const DecisionSchema = z
  .object({
    item_id: z.string().min(1),
    decision_type: z.enum(["CONFIRMED", "ROADMAP", "GAP_DISCLOSED", "EDITED"]),
    final_answer: z
      .string()
      .trim()
      .min(10, "Final audit response must be at least 10 characters."),
    rationale: z
      .string()
      .trim()
      .min(
        8,
        "Active founder rationale is mandatory (passive approval is forbidden)."
      ),
    target_quarter: z.string().trim().nullable().optional(),
    promote_to_policy: z.boolean().default(false),
    review_duration_seconds: z.coerce.number().int().min(1).max(3600).default(25),
  })
  .refine(
    (val) =>
      val.decision_type !== "ROADMAP" ||
      Boolean(val.target_quarter && val.target_quarter.trim().length >= 4),
    {
      message: "Target quarter (e.g., Q3 2026) is required when marking a control as Roadmap.",
      path: ["target_quarter"],
    }
  );

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = DecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid founder checkpoint decision.",
        },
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

    let promotedDocId: string | null = null;

    // Bonus Stage 4 Feature: Promote verified founder decision into Knowledge Vault + re-index chunks
    if (parsed.data.promote_to_policy) {
      const policyTitle = "99-founder-verified-policy-notes.md";
      const existingDocs = await listKnowledgeDocsWithStats(run.workspace_id);
      const existingNotesDoc = existingDocs.find((d) => d.title === policyTitle);

      const newSection = `## ${item.control_id} — ${item.domain} (Founder Verified Policy Note)
**Question Addressed:** ${item.question_text}

**Approved Control Statement:** ${parsed.data.final_answer}

**Decision Classification:** ${parsed.data.decision_type}${parsed.data.target_quarter ? ` (Target: ${parsed.data.target_quarter})` : ""}
**Founder Rationale:** ${parsed.data.rationale}
**Approved Timestamp:** ${new Date().toISOString()}`;

      const combinedMarkdown = existingNotesDoc
        ? `${existingNotesDoc.raw_markdown.trim()}\n\n${newSection}`
        : `# Founder-Approved Security & Governance Policy Notes\n\nThis living policy addendum captures verified executive checkpoint decisions promoted from ProofGate compliance audits.\n\n${newSection}`;

      const { chunks } = chunkMarkdownDocument(combinedMarkdown, policyTitle);
      const embeddings = await embedTextBatch(
        chunks.map((c) => `${c.section_heading}\n${c.content}`)
      );

      const upserted = await upsertKnowledgeDocAndChunks({
        workspace_id: run.workspace_id,
        title: policyTitle,
        category: "security_policy",
        raw_markdown: combinedMarkdown,
        content_hash: computeContentHash(combinedMarkdown),
        chunks: chunks.map((ch, idx) => ({
          doc_title: policyTitle,
          section_heading: ch.section_heading,
          content: ch.content,
          token_estimate: ch.token_estimate,
          embedding: embeddings[idx] ?? null,
        })),
      });

      promotedDocId = upserted.doc.id;
    }

    const saved = await saveHumanCheckpointDecision({
      item_id: item.id,
      workspace_id: run.workspace_id,
      decision_type: parsed.data.decision_type,
      final_answer: parsed.data.final_answer,
      rationale: parsed.data.rationale,
      target_quarter: parsed.data.target_quarter ?? null,
      promoted_to_policy: parsed.data.promote_to_policy,
      promoted_doc_id: promotedDocId,
      review_duration_seconds: parsed.data.review_duration_seconds,
    });

    return NextResponse.json({
      item: saved.item,
      run: saved.run,
      decision: saved.decision,
      promoted_doc_id: promotedDocId,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to save checkpoint decision.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
