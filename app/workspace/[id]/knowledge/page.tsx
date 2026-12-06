import { notFound } from "next/navigation";
import { KnowledgeVaultView } from "@/components/knowledge-vault";
import { isEmbedFunctionConfigured } from "@/lib/embeddings";
import {
  getWorkspaceById,
  listAuditItemsForRun,
  listAuditRunsForWorkspace,
  listChunksForWorkspace,
  listKnowledgeDocsWithStats,
} from "@/lib/repository";
import { computeExportGateSummary } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function WorkspaceKnowledgePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const workspace = await getWorkspaceById(id);
  if (!workspace) {
    notFound();
  }

  const [docs, chunks, runs] = await Promise.all([
    listKnowledgeDocsWithStats(workspace.id),
    listChunksForWorkspace(workspace.id),
    listAuditRunsForWorkspace(workspace.id),
  ]);

  const latestRun = runs[0] ?? null;
  const latestItems = latestRun
    ? await listAuditItemsForRun(latestRun.id)
    : [];
  const gate = computeExportGateSummary(latestItems);

  return (
    <KnowledgeVaultView
      workspace={workspace}
      initialDocs={docs}
      initialChunks={chunks}
      unresolvedCount={gate.unresolvedGatedCount}
      embedConfigured={isEmbedFunctionConfigured()}
    />
  );
}
