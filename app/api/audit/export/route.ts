import { NextResponse } from "next/server";
import { buildGatedExportResult } from "@/lib/exporter";
import {
  getAuditRunById,
  getWorkspaceById,
  listAuditDecisionsForRun,
  listAuditItemsForRun,
} from "@/lib/repository";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const runId = searchParams.get("runId")?.trim();
    const formatParam = searchParams.get("format")?.trim().toLowerCase();
    const format: "csv" | "markdown" =
      formatParam === "markdown" || formatParam === "md" ? "markdown" : "csv";

    if (!runId) {
      return NextResponse.json(
        { error: "Missing required query parameter: runId" },
        { status: 400 }
      );
    }

    const run = await getAuditRunById(runId);
    if (!run) {
      return NextResponse.json(
        { error: "Audit run not found." },
        { status: 404 }
      );
    }

    const workspace = await getWorkspaceById(run.workspace_id);
    if (!workspace) {
      return NextResponse.json(
        { error: "Workspace not found." },
        { status: 404 }
      );
    }

    const [items, decisions] = await Promise.all([
      listAuditItemsForRun(run.id),
      listAuditDecisionsForRun(run.id),
    ]);

    const result = buildGatedExportResult({
      workspace,
      run,
      items,
      decisions,
      format,
    });

    if (!result.ok) {
      return NextResponse.json(result.payload, { status: 409 });
    }

    return new Response(result.body, {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Export failed unexpectedly.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
