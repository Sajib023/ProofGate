import { NextResponse } from "next/server";
import { z } from "zod";
import { parseQuestionnaireCsv } from "@/lib/chunker";
import { createAuditRunWithItems, getWorkspaceById } from "@/lib/repository";

const CreateAuditSchema = z.object({
  workspace_id: z.string().min(1),
  name: z.string().trim().min(2).default("Security Questionnaire Audit"),
  source_filename: z.string().trim().default("questionnaire.csv"),
  csv_text: z.string().trim().min(10, "CSV content is empty."),
});

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let rawInput: Record<string, unknown>;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const workspaceId = String(form.get("workspace_id") ?? "").trim();
      const name = String(form.get("name") ?? "").trim();
      const file = form.get("file");

      if (!file || !(file instanceof File)) {
        return NextResponse.json(
          { error: "Missing CSV file in form-data." },
          { status: 400 }
        );
      }

      const csvText = await file.text();
      rawInput = {
        workspace_id: workspaceId,
        name: name || file.name.replace(/\.csv$/i, ""),
        source_filename: file.name,
        csv_text: csvText,
      };
    } else {
      rawInput = (await req.json()) as Record<string, unknown>;
    }

    const parsed = CreateAuditSchema.safeParse(rawInput);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid CSV audit request." },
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

    const questions = parseQuestionnaireCsv(parsed.data.csv_text);
    const { run, items } = await createAuditRunWithItems({
      workspace_id: parsed.data.workspace_id,
      name: parsed.data.name,
      source_filename: parsed.data.source_filename,
      questions,
    });

    return NextResponse.json({ run, items }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to parse CSV questionnaire.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
