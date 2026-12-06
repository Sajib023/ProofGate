import { NextResponse } from "next/server";
import { z } from "zod";
import { chunkMarkdownDocument, computeContentHash } from "@/lib/chunker";
import { embedTextBatch } from "@/lib/embeddings";
import {
  deleteKnowledgeDoc,
  getWorkspaceById,
  upsertKnowledgeDocAndChunks,
} from "@/lib/repository";
import type { DocCategory } from "@/lib/types";

const IngestSchema = z.object({
  workspace_id: z.string().min(1),
  title: z.string().trim().min(1),
  category: z
    .enum(["security_policy", "architecture", "privacy", "subprocessors"])
    .default("security_policy"),
  raw_markdown: z.string().trim().min(10, "Document content is too short."),
});

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let payload: {
      workspace_id: string;
      title: string;
      category: DocCategory;
      raw_markdown: string;
    };

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const workspaceId = String(form.get("workspace_id") ?? "").trim();
      const categoryRaw = String(
        form.get("category") ?? "security_policy"
      ).trim() as DocCategory;
      const file = form.get("file");

      if (!file || !(file instanceof File)) {
        return NextResponse.json(
          { error: "Missing markdown/text file in form-data." },
          { status: 400 }
        );
      }

      const rawMarkdown = await file.text();
      const customTitle = String(form.get("title") ?? "").trim() || file.name;

      payload = {
        workspace_id: workspaceId,
        title: customTitle,
        category: categoryRaw,
        raw_markdown: rawMarkdown,
      };
    } else {
      payload = await req.json();
    }

    const parsed = IngestSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid document payload." },
        { status: 400 }
      );
    }

    const ws = await getWorkspaceById(parsed.data.workspace_id);
    if (!ws) {
      return NextResponse.json(
        { error: "Workspace not found." },
        { status: 404 }
      );
    }

    const { docTitle, chunks } = chunkMarkdownDocument(
      parsed.data.raw_markdown,
      parsed.data.title
    );
    const contentHash = computeContentHash(parsed.data.raw_markdown);

    const embeddings = await embedTextBatch(
      chunks.map((c) => `${c.section_heading}\n${c.content}`)
    );

    const result = await upsertKnowledgeDocAndChunks({
      workspace_id: parsed.data.workspace_id,
      title: parsed.data.title,
      category: parsed.data.category,
      raw_markdown: parsed.data.raw_markdown,
      content_hash: contentHash,
      chunks: chunks.map((ch, idx) => ({
        doc_title: parsed.data.title || docTitle,
        section_heading: ch.section_heading,
        content: ch.content,
        token_estimate: ch.token_estimate,
        embedding: embeddings[idx] ?? null,
      })),
    });

    return NextResponse.json({
      doc: result.doc,
      chunk_count: result.chunkCount,
      embedded_chunk_count: result.embeddedCount,
      embedding_mode: result.embeddedCount > 0 ? "gte-small" : "fts_only",
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to ingest knowledge doc.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    const docId = searchParams.get("docId")?.trim();

    if (!workspaceId || !docId) {
      return NextResponse.json(
        { error: "Both workspaceId and docId query parameters are required." },
        { status: 400 }
      );
    }

    await deleteKnowledgeDoc(workspaceId, docId);
    return NextResponse.json({ deleted: true, doc_id: docId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to delete document.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
