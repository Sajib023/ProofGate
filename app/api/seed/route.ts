import { NextResponse } from "next/server";
import {
  chunkMarkdownDocument,
  computeContentHash,
  parseQuestionnaireCsv,
} from "@/lib/chunker";
import { embedTextBatch, isEmbedFunctionConfigured } from "@/lib/embeddings";
import {
  createAuditRunWithItems,
  createWorkspace,
  getStorageBackendMode,
  upsertKnowledgeDocAndChunks,
} from "@/lib/repository";
import {
  KESTREL_CAIQ_LITE_CSV,
  KESTREL_COMPANY_PROFILE,
  KESTREL_SEED_DOCS,
} from "@/lib/seed-data";

export async function POST() {
  try {
    const workspace = await createWorkspace({
      name: "Kestrel Cloud (Demo)",
      company_profile: KESTREL_COMPANY_PROFILE,
      is_demo: true,
    });

    let totalChunks = 0;
    let totalEmbedded = 0;

    for (const seedDoc of KESTREL_SEED_DOCS) {
      const { docTitle, chunks } = chunkMarkdownDocument(
        seedDoc.raw_markdown,
        seedDoc.title
      );
      const contentHash = computeContentHash(seedDoc.raw_markdown);
      const embeddings = await embedTextBatch(
        chunks.map((c) => `${c.section_heading}\n${c.content}`)
      );

      const res = await upsertKnowledgeDocAndChunks({
        workspace_id: workspace.id,
        title: seedDoc.title,
        category: seedDoc.category,
        raw_markdown: seedDoc.raw_markdown,
        content_hash: contentHash,
        chunks: chunks.map((ch, idx) => ({
          doc_title: seedDoc.title || docTitle,
          section_heading: ch.section_heading,
          content: ch.content,
          token_estimate: ch.token_estimate,
          embedding: embeddings[idx] ?? null,
        })),
      });

      totalChunks += res.chunkCount;
      totalEmbedded += res.embeddedCount;
    }

    const parsedQuestions = parseQuestionnaireCsv(KESTREL_CAIQ_LITE_CSV);
    const { run, items } = await createAuditRunWithItems({
      workspace_id: workspace.id,
      name: "CSA CAIQ Lite v4 — Enterprise Vendor Security Assessment",
      source_filename: "kestrel-csa-caiq-lite-20q.csv",
      questions: parsedQuestions,
    });

    return NextResponse.json({
      workspace,
      run,
      items_count: items.length,
      docs_ingested: KESTREL_SEED_DOCS.length,
      total_chunks: totalChunks,
      embedded_chunks: totalEmbedded,
      embedding_mode:
        isEmbedFunctionConfigured() && totalEmbedded > 0
          ? "gte-small"
          : "fts_only",
      storage_mode: getStorageBackendMode(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to seed demo workspace.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
