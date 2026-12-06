import { LandingLauncher } from "@/components/landing-launcher";
import { isEmbedFunctionConfigured } from "@/lib/embeddings";
import { isGroqConfigured } from "@/lib/groq";
import { getStorageBackendMode, listWorkspaces } from "@/lib/repository";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const workspaces = await listWorkspaces();

  return (
    <LandingLauncher
      existingWorkspaces={workspaces}
      storageMode={getStorageBackendMode()}
      groqConfigured={isGroqConfigured()}
      embedConfigured={isEmbedFunctionConfigured()}
    />
  );
}
