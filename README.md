# ProofGate

> **Enterprise Security Questionnaire & RFP Evidence Mapper**  
> Built for **HETIC 2026 — AI Agents for Founders** · `$0.00` Equal Access AI · Active Human-in-the-Loop Governance

**ProofGate** maps enterprise security questionnaires (CSA CAIQ Lite, SIG Lite, custom vendor RFPs) against a startup's internal Markdown security and architecture documentation. Instead of rubber-stamping hallucinated `"Yes"` promises that expose founders to contractual breach and fraud liability, ProofGate enforces **verbatim citation verification** and **hard-locks export (`HTTP 409 Conflict`)** until a human founder explicitly resolves every partial, unsupported, or conflicting security claim.

---

## 5-Minute Setup Guide

### 1. Local Quickstart (Zero Paid Dependencies)

```bash
npm install
cp .env.example .env.local
```

Add your free-tier Groq API key (`https://console.groq.com`) in `.env.local`:

```env
GROQ_API_KEY=gsk_your_free_groq_key
GROQ_PRIMARY_MODEL=openai/gpt-oss-20b
GROQ_FALLBACK_MODEL=openai/gpt-oss-120b
```

Start the development server:

```bash
npm run dev
```

Open `http://localhost:3000` and click **"Load Kestrel Cloud Demo (1-Click)"**.  
*(Note: If `NEXT_PUBLIC_SUPABASE_URL` is not configured yet, ProofGate automatically uses a deterministic local FTS + trigram RRF datastore so you can evaluate the full pipeline locally in 30 seconds, and switches automatically to Supabase PostgreSQL + `pgvector` once Supabase credentials are set.)*

### 2. Supabase Database Migration (`pgvector` + `pg_trgm` + Hybrid RRF RPC)

1. Create a free Supabase project at `https://supabase.com`.
2. Open the **SQL Editor** and run [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql).
   - Enables `vector`, `pg_trgm`, and `pgcrypto`.
   - Creates `workspaces`, `knowledge_docs`, `doc_chunks` (with generated English `tsvector` + GIN + HNSW indexes), `audit_runs`, `audit_items`, and `audit_decisions`.
   - Installs `match_doc_chunks_hybrid` (single-RPC Reciprocal Rank Fusion over BM25/FTS + `gte-small` 384-dim cosine similarity, with automatic `ts_rank_cd` + `pg_trgm` fallback when embeddings are `NULL`).
3. Add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to `.env.local`.

### 3. Deploy Built-In `gte-small` Edge Function (Optional, $0.00 Embeddings)

```bash
supabase functions deploy embed-chunk --no-verify-jwt
```

Set `SUPABASE_EMBED_FUNCTION_URL=https://<project-ref>.supabase.co/functions/v1/embed-chunk` in `.env.local`. If omitted, ProofGate seamlessly operates in `fts_only` lexical + trigram RRF mode without error.

### 4. Deploy to Vercel

1. Push the repository to GitHub and import into Vercel.
2. Add the environment variables from `.env.example`.
3. Because questionnaire evaluation is orchestrated per-item via `/api/audit/evaluate` rather than a monolithic server call, runs never hit Vercel serverless function timeouts or Groq 429 bursts.

---

## HETIC 2026 Submission Documentation

### 1. Human Judgment by Design (Active Critical-Thinking Gate)

Enterprise security questionnaires are legally binding representations incorporated into Master Services Agreements (MSAs). A passive AI auto-responder that fabricates `"Yes, we rotate KMS keys annually"` or `"Yes, backups are purged within 30 days"` creates severe legal and security risk.

ProofGate is architected around **active founder judgment**:
- **Hard Server-Side Export Lock (`HTTP 409 Conflict`):** Both the Studio UI and `GET /api/audit/export` block CSV and Markdown Dossier downloads whenever any item has status `PARTIAL`, `UNSUPPORTED`, or `CONFLICTING` without human resolution.
- **Zero Passive "Approve All" Buttons:** Bulk rubber-stamping is strictly omitted by design. For each gated item, the founder confronts an **Adversarial Auditor Challenge Prompt** and must commit one of three explicit decisions with written rationale:
  1. **Confirm & Clarify (`CONFIRMED`):** Supply a verified production fact or resolve a cross-document contradiction.
  2. **Mark as Roadmap (`ROADMAP`):** Commit the missing sub-control to a concrete target delivery quarter (`Q2 2026` – `Q2 2027`).
  3. **Disclose Gap Transparently (`GAP_DISCLOSED`):** Provide an honest `"Not Currently Supported"` response paired with compensating controls.
- **Living Policy Loop:** Checking *"Save decision as new internal Policy Note"* promotes the founder's approved answer into `99-founder-verified-policy-notes.md` and re-indexes its chunks so future RFPs inherit institutional memory automatically.
- **Immutable Audit Trail:** Every human override is appended to `audit_decisions` with timestamp, active review duration, rationale, and previous AI status.

### 2. Frugality & Equal Access AI (`$0.00` Open-Weight Stack)

ProofGate adheres strictly to the **100% Free-Tier / Open-Weight Equal Access Policy**:
- **Stage 1 Zero-Token Ingestion:** Heading-aware Markdown chunking (`#`, `##`, `###`, capped at `<350` words for `gte-small`) and CSV parsing (`papaparse`) spend **0 LLM tokens**.
- **Stage 2 Deterministic 0-Token Short-Circuit:** Before calling Groq, `lib/retrieval.ts` inspects top-3 Hybrid RRF chunks and distinctive domain keyword overlap. Questions with zero substantiating overlap (e.g., unmentioned certifications like `ISO/IEC 27001:2022`) short-circuit deterministically at **0 tokens** directly to the Founder Gate.
- **Tight Per-Question Token Budget:** Each Groq call sends only the question + top 3 chunks (`<900` prompt tokens, `temperature: 0.1`), averaging ~650–950 total tokens per question (~15k tokens for an entire 20-question CAIQ audit = `$0.00`).
- **Resilient Open-Weight Fallback Chain:** Automatically handles free-tier 429 TPM caps with jittered backoff and fails over across open-weight models: `openai/gpt-oss-20b` -> `openai/gpt-oss-120b` -> `qwen/qwen3.8-27b`.

### 3. Responsible AI: Privacy, Anti-Hallucination Guardrails & Failure Modes

- **Deterministic Post-LLM Citation Verifier (`lib/citation-verifier.ts`):** After Groq responds, ProofGate programmatically verifies that (a) every cited `chunk_id` belongs to the retrieved top-3 set and (b) `exact_quote` is a verbatim substring of that chunk's Markdown text. If an LLM claims `SUPPORTED` with zero verified quotes, ProofGate **automatically downgrades** the item to `PARTIAL` and flags `"Citation verification failed"`.
- **Zero Third-Party PII:** The preloaded **Kestrel Cloud** dataset (4 internal policies + 20-question CSA CAIQ Lite CSV) is 100% synthetic. Custom workspaces isolate chunks by `workspace_id` and transmit only top-3 policy excerpts — never customer production PII — during inference.
- **Transparent Limitations & Failure Modes:**
  1. *Policy vs. Runtime Drift:* ProofGate verifies *written* documentation, not live AWS/GCP cloud state. If an architecture doc claims TLS 1.3 is enforced while a load balancer was misconfigured, document retrieval alone cannot detect runtime drift.
  2. *Cross-Document Contradictions:* Real startups frequently have privacy copy written by legal that conflicts with DevOps infrastructure docs (demonstrated in Kestrel Cloud's 30-day vs. 90-day backup retention conflict and US-only vs. EU Frankfurt residency conflict). ProofGate surfaces `CONFLICTING` citations side-by-side rather than picking a winner silently.
  3. *Not Legal Advice:* Final exported questionnaires represent executive representations and require human review before contractual signing.

---

## Verification Commands

```bash
npm run typecheck   # Strict TypeScript verification (tsc --noEmit)
npm run lint        # ESLint flat-config verification
npm test            # Unit & guardrail tests (Chunker, Citation Verifier, HTTP 409 Export Lock)
npm run build       # Production Next.js 16.4 build
```
