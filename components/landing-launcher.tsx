"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FolderPlus,
  GitCompareArrows,
  Loader2,
  Lock,
  Rocket,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type { WorkspaceRow } from "@/lib/types";

export function LandingLauncher({
  existingWorkspaces,
  storageMode,
  groqConfigured,
  embedConfigured,
}: {
  existingWorkspaces: WorkspaceRow[];
  storageMode: "supabase" | "local_fallback";
  groqConfigured: boolean;
  embedConfigured: boolean;
}) {
  const router = useRouter();
  const [seeding, setSeeding] = useState<boolean>(false);
  const [creatingCustom, setCreatingCustom] = useState<boolean>(false);
  const [wsName, setWsName] = useState<string>("");
  const [wsProfile, setWsProfile] = useState<string>("");
  const [policyFiles, setPolicyFiles] = useState<FileList | null>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleLoadKestrelDemo = async () => {
    setSeeding(true);
    setError(null);
    try {
      const res = await fetch("/api/seed", { method: "POST" });
      const data = (await res.json()) as {
        error?: string;
        workspace?: WorkspaceRow;
      };
      if (!res.ok || !data.workspace) {
        throw new Error(data.error || "Failed to initialize demo workspace.");
      }
      router.push(`/workspace/${data.workspace.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo launch failed.");
      setSeeding(false);
    }
  };

  const handleCreateCustomWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) {
      setError("Enter a startup/workspace name.");
      return;
    }

    setCreatingCustom(true);
    setError(null);
    try {
      const wsRes = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: wsName.trim(),
          company_profile: wsProfile.trim(),
        }),
      });
      const wsData = (await wsRes.json()) as {
        error?: string;
        workspace?: WorkspaceRow;
      };
      if (!wsRes.ok || !wsData.workspace) {
        throw new Error(wsData.error || "Failed to create workspace.");
      }

      const workspaceId = wsData.workspace.id;

      // Ingest any uploaded Markdown/TXT policy docs
      if (policyFiles && policyFiles.length > 0) {
        for (const file of Array.from(policyFiles)) {
          const form = new FormData();
          form.append("workspace_id", workspaceId);
          form.append("title", file.name);
          form.append("category", "security_policy");
          form.append("file", file);

          const ingRes = await fetch("/api/knowledge/ingest", {
            method: "POST",
            body: form,
          });
          if (!ingRes.ok) {
            const ingErr = (await ingRes.json()) as { error?: string };
            throw new Error(ingErr.error || `Failed to ingest ${file.name}`);
          }
        }
      }

      // Parse CSV questionnaire if provided
      if (csvFile) {
        const csvForm = new FormData();
        csvForm.append("workspace_id", workspaceId);
        csvForm.append("name", csvFile.name.replace(/\.csv$/i, ""));
        csvForm.append("file", csvFile);

        const csvRes = await fetch("/api/audit/create", {
          method: "POST",
          body: csvForm,
        });
        if (!csvRes.ok) {
          const csvErr = (await csvRes.json()) as { error?: string };
          throw new Error(csvErr.error || "Failed to parse CSV questionnaire.");
        }
      }

      router.push(
        csvFile
          ? `/workspace/${workspaceId}`
          : `/workspace/${workspaceId}/knowledge`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create workspace."
      );
      setCreatingCustom(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      {/* Top Header */}
      <header className="border-b border-[#27272A] bg-[#09090B]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight text-white">
              ProofGate
            </span>
            <span className="rounded border border-[#27272A] bg-[#111114] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              HETIC 2026 · AI AGENTS FOR FOUNDERS
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1 text-[#10B981]">
              <Zap className="h-3 w-3" />
              $0.00 Equal Access AI
            </span>
            <span
              className={`rounded border px-2.5 py-1 ${
                storageMode === "supabase"
                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  : "border-[#27272A] bg-[#111114] text-zinc-400"
              }`}
            >
              DB: {storageMode === "supabase" ? "Supabase pgvector+FTS" : "Local FTS+Trigram"}
            </span>
            <span
              className={`rounded border px-2.5 py-1 ${
                groqConfigured
                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  : "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]"
              }`}
            >
              Groq: {groqConfigured ? "Connected" : "Set GROQ_API_KEY"}
            </span>
            {embedConfigured && (
              <span className="rounded border border-[#06B6D4]/35 bg-[#06B6D4]/10 px-2.5 py-1 text-[#06B6D4]">
                gte-small 384d
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-6 py-12">
        {/* Hero Section */}
        <section className="space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#27272A] bg-[#111114] px-3 py-1 font-mono text-[11px] text-zinc-300">
            <Lock className="h-3 w-3 text-[#F59E0B]" />
            Zero Hallucinated &ldquo;Yes&rdquo; Claims · Mandatory Founder Checkpoint Gate
          </div>

          <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Enterprise Security Questionnaires, Grounded in Verbatim Evidence &amp; Gated by Founder Judgment.
          </h1>

          <p className="max-w-2xl text-sm leading-relaxed text-zinc-400">
            Early-stage founders lose 5–12 hours per enterprise deal answering CSA CAIQ &amp; vendor security RFPs — or worse, let generic AI chatbots rubber-stamp unsupported compliance promises that create legal liability.{" "}
            <strong className="text-zinc-200">ProofGate</strong> maps questionnaires against your internal Markdown docs via Hybrid RRF search, verifies verbatim citations deterministically, and hard-locks export until you resolve every partial, missing, or conflicting control.
          </p>

          {/* 5-Stage Pipeline Strip */}
          <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-5">
            {[
              {
                step: "STAGE 1 · 0 TOK",
                title: "Heading Chunker",
                desc: "Markdown + CSV parsed deterministically",
                icon: Database,
                accent: "text-zinc-300",
              },
              {
                step: "STAGE 2 · 0 TOK",
                title: "Hybrid RRF + Skip",
                desc: "BM25 + gte-small w/ 0-token short-circuit",
                icon: Sparkles,
                accent: "text-[#06B6D4]",
              },
              {
                step: "STAGE 3 · GROQ",
                title: "Adversarial Verifier",
                desc: "gpt-oss-20b + post-LLM quote verifier",
                icon: GitCompareArrows,
                accent: "text-[#10B981]",
              },
              {
                step: "STAGE 4 · HUMAN",
                title: "Founder Gate",
                desc: "Confirm, Roadmap, or Disclose w/ rationale",
                icon: Lock,
                accent: "text-[#F59E0B]",
              },
              {
                step: "STAGE 5 · HTTP 409",
                title: "Gated Export",
                desc: "Verified CSV + Compliance Dossier",
                icon: CheckCircle2,
                accent: "text-[#A855F7]",
              },
            ].map((st) => (
              <div
                key={st.step}
                className="rounded-lg border border-[#27272A] bg-[#111114] p-3"
              >
                <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
                  <span>{st.step}</span>
                  <st.icon className={`h-3.5 w-3.5 ${st.accent}`} />
                </div>
                <div className="mt-1.5 text-xs font-semibold text-zinc-100">
                  {st.title}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                  {st.desc}
                </div>
              </div>
            ))}
          </div>
        </section>

        {error && (
          <div className="rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-xs text-[#F43F5E]">
            {error}
          </div>
        )}

        {/* Dual Action Cards: 1-Click Kestrel Cloud Demo vs Custom Startup Workspace */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Primary Demo Card (7 cols) */}
          <div className="flex flex-col justify-between rounded-xl border border-[#10B981]/35 bg-[#111114] p-6 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="rounded border border-[#10B981]/35 bg-[#10B981]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#10B981]">
                  RECOMMENDED · 1-CLICK JUDGE SANDBOX
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  ZERO PII · 100% SYNTHETIC
                </span>
              </div>

              <h2 className="text-xl font-bold text-white">
                Load Demo Startup: Kestrel Cloud + 20Q CSA CAIQ Lite
              </h2>

              <p className="text-xs leading-relaxed text-zinc-300">
                Instantly seeds a realistic seed-stage B2B observability startup with{" "}
                <strong>4 internal Markdown policies</strong> and a{" "}
                <strong>20-question CSA CAIQ Lite assessment</strong> engineered with real-world partial gaps, missing certifications, and cross-document contradictions:
              </p>

              <ul className="grid grid-cols-1 gap-2 text-xs text-zinc-300 sm:grid-cols-2">
                <li className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[#10B981]">
                    01-security-architecture.md
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-400">
                    TLS 1.3, AES-256 via AWS KMS, VPC — omits key rotation &amp; DR drill cadence.
                  </span>
                </li>
                <li className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[#10B981]">
                    02-access-control-iam.md
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-400">
                    Google SSO, FIDO2 MFA, RBAC — omits quarterly UAR &amp; offboarding SLA.
                  </span>
                </li>
                <li className="rounded border border-[#27272A] bg-[#09090B] p-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[#10B981]">
                    03-incident-response-and-logging.md
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-400">
                    72h breach SLA, 90d logs — no annual pen-test or bug bounty.
                  </span>
                </li>
                <li className="rounded border border-[#A855F7]/35 bg-[#A855F7]/8 p-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[#A855F7]">
                    04-data-privacy-and-subprocessors.md
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-300">
                    GDPR DPA + Subprocessors — <strong>conflicts with Doc 01</strong> on 30d vs 90d backups &amp; EU residency!
                  </span>
                </li>
              </ul>
            </div>

            <div className="mt-6 pt-2">
              <button
                type="button"
                onClick={handleLoadKestrelDemo}
                disabled={seeding}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10B981] px-5 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-[#10B981]/90 disabled:opacity-60"
              >
                {seeding ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Chunking 4 Docs &amp; Seeding 20Q CSA CAIQ Lite...
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Load Kestrel Cloud Demo (1-Click)
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Custom Workspace Card (5 cols) */}
          <form
            onSubmit={handleCreateCustomWorkspace}
            className="flex flex-col justify-between rounded-xl border border-[#27272A] bg-[#111114] p-6 lg:col-span-5"
          >
            <div className="space-y-3.5">
              <div className="flex items-center gap-2">
                <FolderPlus className="h-4 w-4 text-[#06B6D4]" />
                <h2 className="text-base font-semibold text-white">
                  Create Custom Startup Workspace
                </h2>
              </div>
              <p className="text-xs text-zinc-400">
                Upload your own Markdown/TXT security policies and any vendor CSV questionnaire.
              </p>

              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  Organization / Startup Name *
                </label>
                <input
                  type="text"
                  required
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="e.g., Vesper AI Corp"
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 focus:border-[#06B6D4] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  Architecture / Stack Summary (Optional)
                </label>
                <input
                  type="text"
                  value={wsProfile}
                  onChange={(e) => setWsProfile(e.target.value)}
                  placeholder="e.g., B2B FinTech SaaS on AWS eu-west-1 + Supabase"
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 focus:border-[#06B6D4] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  Internal Policy Docs (.md / .txt, multiple allowed)
                </label>
                <input
                  type="file"
                  multiple
                  accept=".md,.markdown,.txt"
                  onChange={(e) => setPolicyFiles(e.target.files)}
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-400 file:mr-2 file:rounded file:border-0 file:bg-[#27272A] file:px-2 file:py-1 file:text-xs file:text-zinc-200"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] text-zinc-300">
                  Questionnaire CSV (control_id, domain, question)
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
                  className="mt-1 w-full rounded border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-400 file:mr-2 file:rounded file:border-0 file:bg-[#27272A] file:px-2 file:py-1 file:text-xs file:text-zinc-200"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingCustom}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-4 py-2.5 text-xs font-semibold text-[#06B6D4] transition hover:bg-[#06B6D4]/25 disabled:opacity-50"
            >
              {creatingCustom ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-4 w-4" />
              )}
              Launch Custom Workspace
            </button>
          </form>
        </section>

        {/* Existing Workspaces List */}
        {existingWorkspaces.length > 0 && (
          <section className="space-y-3">
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Recent Workspaces ({existingWorkspaces.length})
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {existingWorkspaces.map((ws) => (
                <Link
                  key={ws.id}
                  href={`/workspace/${ws.id}`}
                  className="group flex flex-col justify-between rounded-lg border border-[#27272A] bg-[#111114] p-4 transition hover:border-zinc-500"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-zinc-100 group-hover:text-white">
                        {ws.name}
                      </span>
                      {ws.is_demo && (
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                          DEMO
                        </span>
                      )}
                    </div>
                    {ws.company_profile && (
                      <p className="mt-1 line-clamp-2 text-xs text-zinc-500">
                        {ws.company_profile}
                      </p>
                    )}
                  </div>
                  <div className="mt-3 flex items-center justify-between font-mono text-[10px] text-zinc-400">
                    <span>{new Date(ws.created_at).toLocaleDateString()}</span>
                    <span className="inline-flex items-center gap-1 text-[#10B981]">
                      Open Studio <ArrowRight className="h-3 w-3" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
