import { notFound } from "next/navigation";
import { AuditStudio } from "@/components/audit-studio";
import { isGroqConfigured } from "@/lib/groq";
import {
  getWorkspaceById,
  listAuditItemsForRun,
  listAuditRunsForWorkspace,
  listChunksForWorkspace,
  listKnowledgeDocsWithStats,
} from "@/lib/repository";
import type { DocChunkRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function WorkspaceStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ runId?: string }>;
}) {
  const { id } = await params;
  const { runId } = await searchParams;

  const workspace = await getWorkspaceById(id);
  if (!workspace) {
    notFound();
  }

  const [runs, docs, rawChunks] = await Promise.all([
    listAuditRunsForWorkspace(workspace.id),
    listKnowledgeDocsWithStats(workspace.id),
    listChunksForWorkspace(workspace.id),
  ]);

  const activeRun =
    (runId ? runs.find((r) => r.id === runId) : runs[0]) ?? runs[0] ?? null;

  const items = activeRun ? await listAuditItemsForRun(activeRun.id) : [];

  const chunksById: Record<string, Omit<DocChunkRow, "embedding">> = {};
  for (const ch of rawChunks) {
    chunksById[ch.id] = ch;
  }

  return (
    <AuditStudio
      workspace={workspace}
      initialRuns={runs}
      initialRun={activeRun}
      initialItems={items}
      chunksById={chunksById}
      docCount={docs.length}
      groqConfigured={isGroqConfigured()}
    />
  );
}
