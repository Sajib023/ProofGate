import { NextResponse } from "next/server";
import { z } from "zod";
import { createWorkspace, listWorkspaces } from "@/lib/repository";

const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Workspace name is required."),
  company_profile: z.string().trim().default(""),
});

export async function GET() {
  try {
    const workspaces = await listWorkspaces();
    return NextResponse.json({ workspaces });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to list workspaces.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = CreateWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid workspace input." },
        { status: 400 }
      );
    }

    const workspace = await createWorkspace({
      name: parsed.data.name,
      company_profile: parsed.data.company_profile,
      is_demo: false,
    });

    return NextResponse.json({ workspace }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create workspace.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
