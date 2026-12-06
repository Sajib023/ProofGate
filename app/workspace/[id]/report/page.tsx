import { notFound } from "next/navigation";
import { ReportView } from "@/components/report-view";
import {
  getWorkspaceById,
  listAuditDecisionsForRun,
  listAuditItemsForRun,
  listAuditRunsForWorkspace,
  listKnowledgeDocsWithStats,
} from "@/lib/repository";

export const dynamic = "force-dynamic";

export default async function WorkspaceReportPage({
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

  const [runs, docs] = await Promise.all([
    listAuditRunsForWorkspace(workspace.id),
    listKnowledgeDocsWithStats(workspace.id),
  ]);

  const activeRun =
    (runId ? runs.find((r) => r.id === runId) : runs[0]) ?? runs[0] ?? null;

  const [items, decisions] = activeRun
    ? await Promise.all([
        listAuditItemsForRun(activeRun.id),
        listAuditDecisionsForRun(activeRun.id),
      ])
    : [[], []];

  return (
    <ReportView
      workspace={workspace}
      run={activeRun}
      items={items}
      decisions={decisions}
      docCount={docs.length}
    />
  );
}
