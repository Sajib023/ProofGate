# MASTER BUILD SPECIFICATION: ProofGate
> **Enterprise Security Questionnaire & RFP Evidence Mapper (AI Agents for Founders — HETIC 2026)**

You are a Principal Full-Stack & AI Systems Engineer. Build **ProofGate**, a production-ready, frugal, human-in-the-loop AI agent web application that maps enterprise security questionnaires (e.g., CSA CAIQ Lite, vendor RFPs) against a startup's internal security and architecture documentation, strictly gating every partial or unsupported claim behind a mandatory founder review checkpoint before export.

---

## 1. NON-NEGOTIABLE HACKATHON CONSTRAINTS (HETIC 2026)
1. **Equal Access AI Policy (100% Free-Tier / Open-Weight Only):**
   - Runtime LLM inference MUST use **Groq API free tier** with open-weight models only (`openai/gpt-oss-20b` default fast/structured verifier, `openai/gpt-oss-120b` or `llama-3.3-70b-versatile` optional deep-reasoning verifier, `llama-3.1-8b-instant` rate-limit fallback).
   - Embeddings MUST use **Supabase Edge Functions built-in `gte-small`** (`384` dimensions, zero external API keys) with a deterministic Postgres `tsvector` + `pg_trgm` fallback if embeddings are unavailable.
   - NO OpenAI paid APIs, NO Anthropic, NO Pinecone, NO Cohere, NO paid SaaS dependencies.
2. **Mandatory Human Checkpoint (Active Critical Thinking Gate):**
   - Export (CSV / Markdown Audit Package) is **hard-locked** whenever any question has status `PARTIAL`, `UNSUPPORTED`, or `CONFLICTING`.
   - Passive "Approve All" buttons are **strictly forbidden**. For each gated item, the founder must take an explicit, auditable action:
     - **Confirm Policy Decision** (supply missing fact/clarification and optionally save as a new internal policy note),
     - **Mark as Roadmap / Planned Control** (with target quarter), or
     - **Disclose Gap Transparently** (honest "No / Not Currently Supported" answer with compensating control).
   - Every human override is logged in `audit_decisions` with rationale and timestamp.
3. **Strict Citation Transparency & Anti-Hallucination:**
   - Every `SUPPORTED` answer MUST cite exact `doc_title`, `section_heading`, and verbatim `quote_snippet` retrieved from Supabase.
   - If evidence is partial or missing, the agent MUST refuse to fabricate a "Yes" and explicitly state what is verified vs. what is missing.
4. **Zero Third-Party PII:**
   - Preload a realistic 100% synthetic B2B SaaS startup ("Kestrel Cloud") with 4 markdown policy/architecture docs and a 20-question CSA CAIQ Lite-inspired CSV questionnaire containing intentional partial coverages, ambiguities, and genuine gaps.

---

## 2. TECH STACK & ARCHITECTURE
- **Framework:** Next.js 16.4 (App Router, TypeScript strict mode, Tailwind CSS v4, `lucide-react`).
- **Database & Retrieval:** Supabase (PostgreSQL + `pgvector` + `pg_trgm` + `tsvector` generated column + single-RPC Reciprocal Rank Fusion hybrid search).
- **Embeddings:** Supabase Edge Function `embed-chunk` using `new Supabase.ai.Session('gte-small')` (`mean_pool: true, normalize: true`, chunks capped at 350 words / under 512 tokens). Automatic graceful fallback to FTS-only if Edge Function URL is not configured.
- **LLM Inference:** Groq API via official `groq-sdk` (or OpenAI-compatible fetch to `https://api.groq.com/openai/v1/chat/completions`) with strict JSON Schema / structured output parsing via `zod`.
- **Deployment Target:** Vercel (Serverless Route Handlers with streaming NDJSON / SSE progress so long runs never hit function timeout).

### Groq Free-Tier Rate-Limit & Frugality Engine (`lib/groq.ts`)
Because Groq free-tier models have tight per-minute token caps (~8,000 TPM on `gpt-oss-120b`/`gpt-oss-20b` and 30 RPM):
- Process questionnaire rows through a **client-orchestrated, single-question (or batch-of-2) Route Handler** (`/api/audit/evaluate-question`) rather than one monolithic long-running server call. This prevents both Vercel timeouts and Groq 429 bursts.
- Enforce a **token budget per question**: send ONLY the question + top 3 retrieved evidence chunks (max ~900 input tokens, `max_tokens: 450`, `temperature: 0.1`).
- Implement **automatic 429 backoff + model fallback chain**:
  1. Primary: `process.env.GROQ_PRIMARY_MODEL || "openai/gpt-oss-20b"`
  2. Fallback 1: `llama-3.1-8b-instant`
  3. Fallback 2: `llama-3.3-70b-versatile`
- Record `prompt_tokens`, `completion_tokens`, `latency_ms`, `model_used`, and `retrieval_mode` (`hybrid_rrf` | `fts_only`) per question in Supabase for the live Frugality Telemetry panel.

---

## 3. SUPABASE DATABASE SCHEMA (`supabase/migrations/001_init.sql`)
Generate a complete, idempotent SQL migration including:

1. **Extensions:** `vector`, `pg_trgm`, `pgcrypto`.
2. **Tables:**
   - `workspaces`: `id uuid pk`, `name text`, `company_profile text`, `is_demo boolean`, `created_at timestamptz`.
   - `knowledge_docs`: `id uuid pk`, `workspace_id uuid fk`, `title text`, `category text` (`security_policy` | `architecture` | `privacy` | `subprocessors`), `raw_markdown text`, `content_hash text`, `created_at timestamptz`.
   - `doc_chunks`: `id uuid pk`, `doc_id uuid fk`, `workspace_id uuid fk`, `doc_title text`, `section_heading text`, `content text`, `token_estimate int`, `fts tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(section_heading, '') || ' ' || content)) STORED`, `embedding vector(384)`.
     - GIN index on `fts`, HNSW index on `embedding` (`vector_cosine_ops`), GIN `gin_trgm_ops` index on `content`.
   - `audit_runs`: `id uuid pk`, `workspace_id uuid fk`, `name text`, `source_filename text`, `status text` (`draft` | `running` | `needs_review` | `ready_to_export`), `total_questions int`, `supported_count int`, `partial_count int`, `unsupported_count int`, `resolved_human_count int`, `total_prompt_tokens int`, `total_completion_tokens int`, `manual_baseline_minutes int` (default `total_questions * 15`), `actual_review_seconds int`, `created_at timestamptz`.
   - `audit_items`: `id uuid pk`, `run_id uuid fk`, `control_id text`, `domain text`, `question_text text`, `agent_status text` (`PENDING` | `SUPPORTED` | `PARTIAL` | `UNSUPPORTED` | `CONFLICTING`), `draft_answer text`, `confidence_score numeric`, `verified_claims jsonb`, `missing_evidence jsonb`, `citations jsonb` (`[{chunk_id, doc_title, section_heading, quote, rrf_score}]`), `challenge_prompt text` (specific critical-thinking question posed to the founder), `human_status text` (`UNREVIEWED` | `CONFIRMED` | `ROADMAP` | `GAP_DISCLOSED` | `EDITED`), `final_answer text`, `human_rationale text`, `target_quarter text`, `reviewed_at timestamptz`, `model_used text`, `prompt_tokens int`, `completion_tokens int`, `latency_ms int`.
3. **Hybrid Search RPC (`match_doc_chunks_hybrid`):**
   - Inputs: `p_workspace_id uuid`, `p_query_text text`, `p_query_embedding vector(384)` (nullable), `p_match_count int default 5`, `p_rrf_k int default 50`.
   - Uses two CTEs (`full_text` using `websearch_to_tsquery('english', p_query_text)` + `ts_rank_cd` and `semantic` using `embedding <=> p_query_embedding`) joined with `FULL OUTER JOIN` and ranked by Reciprocal Rank Fusion: `coalesce(1.0 / (p_rrf_k + full_text.rank_ix), 0.0) + coalesce(1.0 / (p_rrf_k + semantic.rank_ix), 0.0)`.
   - If `p_query_embedding IS NULL`, seamlessly falls back to `ts_rank_cd` + `similarity(content, p_query_text)` so retrieval never breaks.

---

## 4. MULTI-STEP AGENT PIPELINE (5 DETERMINISTIC + AGENTIC STAGES)

1. **Stage 1 — Deterministic Ingestion & Chunking (0 LLM Tokens):**
   - Parse uploaded Markdown/TXT policy docs by heading hierarchy (`#`, `##`, `###`) into overlapping semantic chunks (target 180–300 words, max 400 words) preserving `doc_title` and `section_heading`.
   - Parse uploaded CSV questionnaires (using `papaparse`, supporting columns `control_id`, `domain`, `question` with auto-detection).
   - Generate `gte-small` embeddings via Supabase Edge Function (or skip cleanly into FTS mode).
2. **Stage 2 — Hybrid Evidence Retrieval (0 LLM Tokens):**
   - For each question, run `match_doc_chunks_hybrid` in Supabase and fetch top 3 chunks + scores.
   - **Deterministic Short-Circuit:** If top chunk score is below threshold (no lexical or semantic overlap at all), skip the LLM call entirely, mark `UNSUPPORTED` (`0` tokens spent), and route straight to the Human Checkpoint.
3. **Stage 3 — Strict Grounded Claim Verification (Groq API):**
   - Call Groq with a strict system prompt instructing the model to act as an adversarial compliance auditor.
   - Required JSON output schema (validated with `zod`):
     ```json
     {
       "status": "SUPPORTED | PARTIAL | UNSUPPORTED | CONFLICTING",
       "confidence": 0.0,
       "draft_answer": "Concise, audit-ready response grounded ONLY in provided chunks. Never claim unsupported controls.",
       "verified_claims": ["Specific fact proven by evidence"],
       "missing_evidence": ["Specific sub-requirement from the question not found in docs"],
       "citations": [
         {
           "chunk_id": "uuid",
           "doc_title": "string",
           "section_heading": "string",
           "exact_quote": "verbatim substring from chunk"
         }
       ],
       "founder_challenge_prompt": "One sharp critical-thinking question forcing the founder to make a real policy/risk decision (required if status != SUPPORTED)."
     }
     ```
   - **Deterministic Citation Verifier (Post-LLM Guardrail):** Verify programmatically that every returned `chunk_id` exists in the retrieved top-3 set and that `exact_quote` is actually grounded in the chunk text. If the LLM claims `SUPPORTED` with zero valid citations, **automatically downgrade** status to `PARTIAL` and flag `"Citation verification failed"`.
4. **Stage 4 — Mandatory Human Checkpoint (Evidence Gate):**
   - UI surfaces a focused **Review Queue** sorted by risk (`CONFLICTING` -> `UNSUPPORTED` -> `PARTIAL` -> `SUPPORTED`).
   - Shows side-by-side:
     - Left: Questionnaire item, agent's `verified_claims` (green) vs. `missing_evidence` (amber/red), and the `founder_challenge_prompt`.
     - Right: Verbatim cited source chunks highlighted in context + interactive **Decision Gate** (`Confirm & Clarify`, `Mark as Roadmap`, `Disclose Gap`) requiring a short founder rationale.
   - Bonus feature: Checkbox **"Save decision as new internal Policy Note"** — appends the founder's verified answer into `knowledge_docs` + re-indexes chunks so future questionnaires automatically inherit the decision.
5. **Stage 5 — Gated Export & Audit Trail:**
   - Export buttons (`Download Verified CSV`, `Download Markdown Compliance Dossier`) remain **disabled with a live blocker counter** (`"7 gated items require founder judgment before export"`) until 100% of `PARTIAL`, `UNSUPPORTED`, and `CONFLICTING` items are resolved by a human.
   - Exported CSV includes columns: `control_id, domain, question, final_answer, evidence_status, citations, human_reviewed, human_decision_type, reviewed_at`.

---

## 5. PRELOADED DEMO SEED DATA (`lib/seed-data.ts`)
Include a 1-click **"Load Demo Startup (Kestrel Cloud + CSA CAIQ Lite)"** button on the landing/workspace screen that seeds:
- **4 Synthetic Internal Docs** (rich, realistic technical markdown, ~400–600 words each):
  1. `01-security-architecture.md` (AWS us-east-1, TLS 1.3 in transit, AES-256 at rest via AWS KMS, VPC isolation — *intentionally omits key rotation schedule and DR RPO/RTO test frequency*).
  2. `02-access-control-iam.md` (SSO via Google Workspace, MFA enforced for prod, RBAC least privilege — *intentionally omits quarterly access review cadence and contractor offboarding SLA*).
  3. `03-incident-response-and-logging.md` (72-hour breach notification, centralized logs retained 90 days — *intentionally omits annual pen-test report and bug bounty program*).
  4. `04-data-privacy-and-subprocessors.md` (Supabase, Vercel, Stripe, GDPR DPA available — *intentionally conflicts with doc 01 on backup retention: 30 days vs. 90 days, so judges see a real `CONFLICTING` alert!*).
- **20-Question CSA CAIQ Lite CSV** spanning Encryption, IAM, Incident Response, Business Continuity, Data Privacy, SDLC, and Compliance — engineered to produce roughly:
  - ~8 `SUPPORTED` (with crisp verbatim citations),
  - ~6 `PARTIAL` (e.g., encryption exists, key rotation undocumented),
  - ~4 `UNSUPPORTED` (e.g., SOC 2 Type II report, annual third-party penetration test, ISO 27001),
  - ~2 `CONFLICTING` (e.g., backup retention mismatch between docs).

---

## 6. UI/UX DESIGN & PAGES (LINEAR / RAYCAST DEVELOPER-FIRST AESTHETIC)
- **Visual Language:** Ultra-crisp dark mode (`#09090B` background, `#111114` elevated surfaces, `1px solid #27272A` hairline borders, crisp monospace metadata for Control IDs, token counts, and RRF scores).
- **Semantic Status Pills:**
  - `SUPPORTED`: Emerald (`#10B981`)
  - `PARTIAL`: Amber (`#F59E0B`)
  - `UNSUPPORTED`: Rose (`#F43F5E`)
  - `CONFLICTING`: Violet/Orange (`#A855F7`)
  - `HUMAN VERIFIED`: Cyan (`#06B6D4`)
- **Navigation Layout (4 Focused Views):**
  1. **`/` — Overview & Quick Launch:** Value proposition, 1-click **"Load Kestrel Cloud Demo"**, or create a custom workspace by uploading Markdown docs + CSV questionnaire.
  2. **`/workspace/[id]` — Evidence Audit & Human Checkpoint Studio:**
     - Top bar: Audit progress bar, live Groq TPM/token counter, `$0.00` Equal Access badge, and the **Export Gate button** (locked/unlocked state).
     - 3-pane desktop layout (responsive stacked on mobile):
       - **Left Rail:** Filterable list of questionnaire items grouped by status with risk indicators.
       - **Center Pane:** Selected question, agent draft answer, **Verified vs. Missing Evidence diff cards**, and the **Founder Critical Thinking Challenge Gate** form.
       - **Right Pane:** **Source Evidence Inspector** showing retrieved chunks, hybrid RRF score breakdown (BM25/FTS rank + Vector rank), and highlighted verbatim quotes.
  3. **`/workspace/[id]/knowledge` — Knowledge Vault:** View/upload/delete Markdown policy docs, inspect chunk count and embedding status (`gte-small` vs `fts`), and view founder-approved policy notes promoted from checkpoints.
  4. **`/workspace/[id]/report` — Time-Saved, Frugality & Responsible AI Report:**
     - Live benchmark comparison: **Manual Baseline** (e.g., 20 questions × 15 min = 5.0 hrs) vs. **ProofGate Assisted** (agent execution time + actual tracked founder review time) with hours & % time saved.
     - **Frugality Breakdown:** Total Groq tokens used, LLM calls skipped via deterministic short-circuit, average tokens/question, exact runtime cost (`$0.00`), and model distribution.
     - **Human Judgment Audit Log:** Table of every gated decision made by the founder, showing what the AI did vs. what the human decided and why.
     - **1-Click "Copy Hackathon Report Markdown"** button that generates a clean Markdown summary ready for Devpost submission (Time-Saved Report + Human Judgment section + Responsible AI & Limitations section).

---

## 7. DIRECTORY STRUCTURE
```text
├── app/
│   ├── layout.tsx
│   ├── page.tsx
│   ├── workspace/[id]/
│   │   ├── page.tsx                 # Main Audit & Human Checkpoint Studio
│   │   ├── knowledge/page.tsx       # Policy Docs & Chunk Inspector
│   │   └── report/page.tsx          # Time-Saved, Frugality & Responsible AI Report
│   └── api/
│       ├── seed/route.ts            # Seeds Kestrel Cloud demo workspace + 20Q audit
│       ├── knowledge/ingest/route.ts# Chunks markdown + calls Supabase embed + upserts
│       ├── audit/create/route.ts    # Parses uploaded CSV questionnaire
│       ├── audit/evaluate/route.ts  # Evaluates 1 question (Hybrid RRF + Groq + Citation Guardrail)
│       ├── audit/decision/route.ts  # Saves human checkpoint decision + optional policy promotion
│       └── audit/export/route.ts    # Enforces server-side export lock; returns CSV or Markdown
├── components/
│   ├── audit-studio.tsx             # 3-pane studio + sequential throttled runner
│   ├── checkpoint-gate.tsx          # Active critical-thinking decision form
│   ├── evidence-inspector.tsx       # Verbatim citation viewer + RRF telemetry
│   ├── frugality-hud.tsx            # Live token/cost/rate-limit header badge
│   └── report-view.tsx              # Time-saved charts + copyable Devpost report
├── lib/
│   ├── supabase/server.ts           # Typed Supabase server client
│   ├── chunker.ts                   # Deterministic markdown heading-aware chunker
│   ├── embeddings.ts                # Calls Supabase Edge Function gte-small w/ graceful null fallback
│   ├── retrieval.ts                 # Calls match_doc_chunks_hybrid RPC + deterministic short-circuit
│   ├── groq.ts                      # Groq client + Zod validation + 429 backoff + model fallback
│   ├── citation-verifier.ts         # Deterministic post-LLM quote & chunk ID verification
│   └── seed-data.ts                 # Kestrel Cloud 4 docs + 20-question CSA CAIQ Lite CSV
├── supabase/
│   ├── migrations/001_init.sql
│   └── functions/embed-chunk/index.ts
├── .env.example
└── README.md                        # Complete setup + HETIC 2026 Human Judgment & Responsible AI docs
```

---

## 8. ENVIRONMENT VARIABLES (`.env.example`)
```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GROQ_API_KEY=
GROQ_PRIMARY_MODEL=openai/gpt-oss-20b
GROQ_FALLBACK_MODEL=llama-3.1-8b-instant
# Optional: set after deploying supabase/functions/embed-chunk for hybrid vector+FTS search
SUPABASE_EMBED_FUNCTION_URL=
```

---

## 9. EXECUTION & VERIFICATION REQUIREMENTS
Build the complete, working application end-to-end with zero placeholder `TODO`s or mock LLM responses:
1. Ensure `npm run build` and `tsc --noEmit` pass cleanly with zero TypeScript or ESLint errors.
2. Verify that server-side export gating in `/api/audit/export` returns `HTTP 409 Conflict` with the count of unresolved gated items if someone tries to bypass the disabled UI button.
3. Verify that the **Deterministic Citation Verifier** catches and downgrades any ungrounded `SUPPORTED` output.
4. Include a clear `README.md` with:
   - 5-minute setup instructions (Supabase SQL migration -> Edge Function deploy -> Vercel deploy).
   - Dedicated **Human Judgment by Design**, **Frugality & Equal Access AI**, and **Responsible AI (Privacy, Limitations, Failure Modes)** sections formatted directly for the HETIC 2026 submission.