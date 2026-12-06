-- ============================================================================
-- ProofGate — Enterprise Security Questionnaire & RFP Evidence Mapper
-- HETIC 2026 | Supabase Schema & Hybrid RRF Search Migration (Idempotent)
-- ============================================================================

-- 1. Extensions
create extension if not exists vector;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

-- 2. Workspaces
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  company_profile text not null default '',
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- 3. Knowledge Docs (Internal Security, Architecture, Privacy, Subprocessor Docs)
create table if not exists public.knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  category text not null check (category in ('security_policy', 'architecture', 'privacy', 'subprocessors')),
  raw_markdown text not null,
  content_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_docs_workspace_id
  on public.knowledge_docs(workspace_id);

create index if not exists idx_knowledge_docs_content_hash
  on public.knowledge_docs(workspace_id, content_hash);

-- 4. Document Chunks (384-dim gte-small embeddings + stored English tsvector + trigram)
create table if not exists public.doc_chunks (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.knowledge_docs(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  doc_title text not null,
  section_heading text not null default '',
  content text not null,
  token_estimate int not null default 0,
  fts tsvector generated always as (
    to_tsvector('english', coalesce(section_heading, '') || ' ' || content)
  ) stored,
  embedding vector(384)
);

create index if not exists idx_doc_chunks_workspace_id
  on public.doc_chunks(workspace_id);

create index if not exists idx_doc_chunks_doc_id
  on public.doc_chunks(doc_id);

create index if not exists idx_doc_chunks_fts
  on public.doc_chunks using gin (fts);

create index if not exists idx_doc_chunks_embedding_hnsw
  on public.doc_chunks using hnsw (embedding vector_cosine_ops);

create index if not exists idx_doc_chunks_content_trgm
  on public.doc_chunks using gin (content gin_trgm_ops);

-- 5. Audit Runs (Questionnaire Evaluations & Frugality / Time-Saved Telemetry)
create table if not exists public.audit_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  source_filename text not null default 'questionnaire.csv',
  status text not null default 'draft' check (
    status in ('draft', 'running', 'needs_review', 'ready_to_export')
  ),
  total_questions int not null default 0,
  supported_count int not null default 0,
  partial_count int not null default 0,
  unsupported_count int not null default 0,
  conflicting_count int not null default 0,
  resolved_human_count int not null default 0,
  total_prompt_tokens int not null default 0,
  total_completion_tokens int not null default 0,
  manual_baseline_minutes int not null default 0,
  actual_review_seconds int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_runs_workspace_id
  on public.audit_runs(workspace_id, created_at desc);

-- 6. Audit Items (Per-Question Agent Verification & Human Checkpoint State)
create table if not exists public.audit_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.audit_runs(id) on delete cascade,
  sort_order int not null default 0,
  control_id text not null,
  domain text not null default 'General',
  question_text text not null,
  agent_status text not null default 'PENDING' check (
    agent_status in ('PENDING', 'SUPPORTED', 'PARTIAL', 'UNSUPPORTED', 'CONFLICTING')
  ),
  draft_answer text not null default '',
  confidence_score numeric(4,3) not null default 0.000,
  verified_claims jsonb not null default '[]'::jsonb,
  missing_evidence jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  challenge_prompt text,
  human_status text not null default 'UNREVIEWED' check (
    human_status in ('UNREVIEWED', 'CONFIRMED', 'ROADMAP', 'GAP_DISCLOSED', 'EDITED')
  ),
  final_answer text,
  human_rationale text,
  target_quarter text,
  reviewed_at timestamptz,
  model_used text,
  retrieval_mode text check (
    retrieval_mode is null or retrieval_mode in ('hybrid_rrf', 'fts_only', 'short_circuit')
  ),
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  latency_ms int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_items_run_id
  on public.audit_items(run_id, sort_order asc);

-- 7. Immutable Human Checkpoint Audit Log (audit_decisions)
create table if not exists public.audit_decisions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.audit_runs(id) on delete cascade,
  item_id uuid not null references public.audit_items(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  previous_agent_status text not null,
  decision_type text not null check (
    decision_type in ('CONFIRMED', 'ROADMAP', 'GAP_DISCLOSED', 'EDITED')
  ),
  final_answer text not null,
  rationale text not null,
  target_quarter text,
  promoted_to_policy boolean not null default false,
  promoted_doc_id uuid references public.knowledge_docs(id) on delete set null,
  review_duration_seconds int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_decisions_run_id
  on public.audit_decisions(run_id, created_at desc);

create index if not exists idx_audit_decisions_workspace_id
  on public.audit_decisions(workspace_id, created_at desc);

-- 8. Single-RPC Hybrid Reciprocal Rank Fusion Search (Vector + FTS + Trigram Fallback)
create or replace function public.match_doc_chunks_hybrid(
  p_workspace_id uuid,
  p_query_text text,
  p_query_embedding vector(384) default null,
  p_match_count int default 5,
  p_rrf_k int default 50
)
returns table (
  id uuid,
  doc_id uuid,
  doc_title text,
  section_heading text,
  content text,
  token_estimate int,
  fts_rank int,
  fts_score float8,
  vector_rank int,
  similarity_score float8,
  rrf_score float8,
  retrieval_mode text
)
language plpgsql
stable
as $$
declare
  v_clean_query text := trim(coalesce(p_query_text, ''));
  v_web_tsquery tsquery;
  v_or_tsquery tsquery;
  v_has_vectors boolean := false;
  v_pool_limit int := greatest(p_match_count * 4, 20);
begin
  if v_clean_query = '' then
    return;
  end if;

  v_web_tsquery := websearch_to_tsquery('english', v_clean_query);
  v_or_tsquery := nullif(
    replace(plainto_tsquery('english', v_clean_query)::text, ' & ', ' | '),
    ''
  )::tsquery;

  if p_query_embedding is not null then
    select exists (
      select 1
      from public.doc_chunks dc
      where dc.workspace_id = p_workspace_id
        and dc.embedding is not null
    ) into v_has_vectors;
  end if;

  if p_query_embedding is not null and v_has_vectors then
    -- Hybrid RRF Mode: Full-Text (ts_rank_cd) FULL OUTER JOIN Vector Cosine (HNSW)
    return query
    with full_text as (
      select
        dc.id,
        (
          coalesce(ts_rank_cd(dc.fts, v_web_tsquery) * 2.0, 0.0) +
          coalesce(case when v_or_tsquery is not null then ts_rank_cd(dc.fts, v_or_tsquery) else 0.0 end, 0.0)
        )::float8 as raw_fts_score,
        row_number() over (
          order by (
            coalesce(ts_rank_cd(dc.fts, v_web_tsquery) * 2.0, 0.0) +
            coalesce(case when v_or_tsquery is not null then ts_rank_cd(dc.fts, v_or_tsquery) else 0.0 end, 0.0)
          ) desc
        )::int as rank_ix
      from public.doc_chunks dc
      where dc.workspace_id = p_workspace_id
        and (
          (v_web_tsquery <> ''::tsquery and dc.fts @@ v_web_tsquery)
          or (v_or_tsquery is not null and dc.fts @@ v_or_tsquery)
        )
      limit v_pool_limit
    ),
    semantic as (
      select
        dc.id,
        (1.0 - (dc.embedding <=> p_query_embedding))::float8 as sem_similarity,
        row_number() over (
          order by dc.embedding <=> p_query_embedding asc
        )::int as rank_ix
      from public.doc_chunks dc
      where dc.workspace_id = p_workspace_id
        and dc.embedding is not null
      order by dc.embedding <=> p_query_embedding asc
      limit v_pool_limit
    ),
    fused as (
      select
        coalesce(ft.id, sem.id) as chunk_id,
        ft.rank_ix as fts_rank_ix,
        coalesce(ft.raw_fts_score, 0.0)::float8 as fts_raw,
        sem.rank_ix as vec_rank_ix,
        coalesce(sem.sem_similarity, 0.0)::float8 as sem_sim,
        (
          coalesce(1.0 / (p_rrf_k + ft.rank_ix), 0.0) +
          coalesce(1.0 / (p_rrf_k + sem.rank_ix), 0.0)
        )::float8 as combined_rrf
      from full_text ft
      full outer join semantic sem on ft.id = sem.id
    )
    select
      dc.id,
      dc.doc_id,
      dc.doc_title,
      dc.section_heading,
      dc.content,
      dc.token_estimate,
      f.fts_rank_ix as fts_rank,
      f.fts_raw as fts_score,
      f.vec_rank_ix as vector_rank,
      f.sem_sim as similarity_score,
      f.combined_rrf as rrf_score,
      'hybrid_rrf'::text as retrieval_mode
    from fused f
    join public.doc_chunks dc on dc.id = f.chunk_id
    order by f.combined_rrf desc, f.sem_sim desc, f.fts_raw desc
    limit p_match_count;
  else
    -- Deterministic FTS + Trigram Fallback Mode (Zero Embedding Dependency)
    return query
    with full_text as (
      select
        dc.id,
        (
          coalesce(ts_rank_cd(dc.fts, v_web_tsquery) * 2.0, 0.0) +
          coalesce(case when v_or_tsquery is not null then ts_rank_cd(dc.fts, v_or_tsquery) else 0.0 end, 0.0)
        )::float8 as raw_fts_score,
        row_number() over (
          order by (
            coalesce(ts_rank_cd(dc.fts, v_web_tsquery) * 2.0, 0.0) +
            coalesce(case when v_or_tsquery is not null then ts_rank_cd(dc.fts, v_or_tsquery) else 0.0 end, 0.0)
          ) desc
        )::int as rank_ix
      from public.doc_chunks dc
      where dc.workspace_id = p_workspace_id
        and (
          (v_web_tsquery <> ''::tsquery and dc.fts @@ v_web_tsquery)
          or (v_or_tsquery is not null and dc.fts @@ v_or_tsquery)
        )
      limit v_pool_limit
    ),
    trigram as (
      select
        dc.id,
        similarity(coalesce(dc.section_heading, '') || ' ' || dc.content, v_clean_query)::float8 as trgm_sim,
        row_number() over (
          order by similarity(coalesce(dc.section_heading, '') || ' ' || dc.content, v_clean_query) desc
        )::int as rank_ix
      from public.doc_chunks dc
      where dc.workspace_id = p_workspace_id
        and similarity(coalesce(dc.section_heading, '') || ' ' || dc.content, v_clean_query) > 0.02
      order by trgm_sim desc
      limit v_pool_limit
    ),
    fused as (
      select
        coalesce(ft.id, tg.id) as chunk_id,
        ft.rank_ix as fts_rank_ix,
        coalesce(ft.raw_fts_score, 0.0)::float8 as fts_raw,
        null::int as vec_rank_ix,
        coalesce(tg.trgm_sim, 0.0)::float8 as trgm_score,
        (
          coalesce(1.0 / (p_rrf_k + ft.rank_ix), 0.0) +
          coalesce(1.0 / (p_rrf_k + tg.rank_ix), 0.0)
        )::float8 as combined_rrf
      from full_text ft
      full outer join trigram tg on ft.id = tg.id
    )
    select
      dc.id,
      dc.doc_id,
      dc.doc_title,
      dc.section_heading,
      dc.content,
      dc.token_estimate,
      f.fts_rank_ix as fts_rank,
      f.fts_raw as fts_score,
      f.vec_rank_ix as vector_rank,
      f.trgm_score as similarity_score,
      f.combined_rrf as rrf_score,
      'fts_only'::text as retrieval_mode
    from fused f
    join public.doc_chunks dc on dc.id = f.chunk_id
    order by f.combined_rrf desc, f.fts_raw desc, f.trgm_score desc
    limit p_match_count;
  end if;
end;
$$;
