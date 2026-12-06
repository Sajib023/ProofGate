import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isSupabaseConfigured, getSupabaseServerClient } from "./supabase/server.ts";
import type {
  AgentStatus,
  AuditDecisionRow,
  AuditItemRow,
  AuditRunRow,
  AuditRunStatus,
  DocCategory,
  DocChunkRow,
  HumanStatus,
  KnowledgeDocRow,
  KnowledgeDocWithStats,
  RetrievalMode,
  RetrievedChunk,
  WorkspaceRow,
} from "./types.ts";
import { computeExportGateSummary } from "./types.ts";

interface LocalDatabaseSchema {
  workspaces: WorkspaceRow[];
  knowledge_docs: KnowledgeDocRow[];
  doc_chunks: DocChunkRow[];
  audit_runs: AuditRunRow[];
  audit_items: AuditItemRow[];
  audit_decisions: AuditDecisionRow[];
}

const EMPTY_DB: LocalDatabaseSchema = {
  workspaces: [],
  knowledge_docs: [],
  doc_chunks: [],
  audit_runs: [],
  audit_items: [],
  audit_decisions: [],
};

function resolveLocalDbPath(): string {
  if (process.env.VERCEL) {
    return path.join("/tmp", "proofgate-local-db.json");
  }
  const cwdCandidate = path.join(process.cwd(), ".proofgate-local-db.json");
  try {
    const dir = path.dirname(cwdCandidate);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    accessSync(dir, constants.W_OK);
    return cwdCandidate;
  } catch {
    return path.join("/tmp", "proofgate-local-db.json");
  }
}

function readLocalDb(): LocalDatabaseSchema {
  const filePath = resolveLocalDbPath();
  if (!existsSync(filePath)) {
    return structuredClone(EMPTY_DB);
  }
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LocalDatabaseSchema>;
    return {
      workspaces: parsed.workspaces ?? [],
      knowledge_docs: parsed.knowledge_docs ?? [],
      doc_chunks: parsed.doc_chunks ?? [],
      audit_runs: parsed.audit_runs ?? [],
      audit_items: parsed.audit_items ?? [],
      audit_decisions: parsed.audit_decisions ?? [],
    };
  } catch {
    return structuredClone(EMPTY_DB);
  }
}

function writeLocalDb(db: LocalDatabaseSchema): void {
  const filePath = resolveLocalDbPath();
  writeFileSync(filePath, JSON.stringify(db, null, 2), "utf8");
}

// ============================================================================
// Deterministic English Stem + Trigram + Cosine RRF for Local Fallback Store
// Mirrors `match_doc_chunks_hybrid` in `supabase/migrations/001_init.sql`
// ============================================================================

const ENGLISH_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for",
  "from", "has", "have", "how", "in", "into", "is", "it", "its", "of", "on",
  "or", "our", "out", "please", "such", "that", "the", "their", "them", "then",
  "there", "these", "they", "this", "to", "up", "use", "used", "using", "was",
  "we", "were", "what", "when", "where", "whether", "which", "who", "will",
  "with", "within", "you", "your",
]);

function lightStem(token: string): string {
  if (token.length <= 4) return token;
  return token
    .replace(/izations?$/, "ize")
    .replace(/ations?$/, "ate")
    .replace(/(?:ing|edly|ed|ies|es|s)$/, (m) => (m === "ies" ? "y" : ""));
}

function tokenizeEnglish(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && !ENGLISH_STOPWORDS.has(t))
    .map(lightStem);
}

function buildTrigrams(text: string): Set<string> {
  const clean = `  ${text.toLowerCase().replace(/\s+/g, " ").trim()} `;
  const set = new Set<string>();
  for (let i = 0; i <= clean.length - 3; i++) {
    set.add(clean.slice(i, i + 3));
  }
  return set;
}

function trigramSimilarity(a: string, b: string): number {
  const setA = buildTrigrams(a);
  const setB = buildTrigrams(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const tg of setA) {
    if (setB.has(tg)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function runLocalHybridRrf(params: {
  chunks: DocChunkRow[];
  queryText: string;
  queryEmbedding: number[] | null;
  matchCount: number;
  rrfK: number;
}): RetrievedChunk[] {
  const queryTokens = tokenizeEnglish(params.queryText);
  if (queryTokens.length === 0 || params.chunks.length === 0) {
    return [];
  }

  // Compute IDF across workspace chunks for realistic BM25/ts_rank_cd scoring
  const docFreq = new Map<string, number>();
  const uniqueQueryTokens = Array.from(new Set(queryTokens));
  const chunkTokensMap = new Map<string, string[]>();

  for (const chunk of params.chunks) {
    const tokens = tokenizeEnglish(`${chunk.section_heading} ${chunk.content}`);
    chunkTokensMap.set(chunk.id, tokens);
    const uniqueInChunk = new Set(tokens);
    for (const qt of uniqueQueryTokens) {
      if (uniqueInChunk.has(qt)) {
        docFreq.set(qt, (docFreq.get(qt) ?? 0) + 1);
      }
    }
  }

  const totalChunks = params.chunks.length;
  const ftsScored: { id: string; score: number }[] = [];

  for (const chunk of params.chunks) {
    const tokens = chunkTokensMap.get(chunk.id) ?? [];
    if (tokens.length === 0) continue;

    const termCounts = new Map<string, number>();
    for (const t of tokens) {
      termCounts.set(t, (termCounts.get(t) ?? 0) + 1);
    }

    let score = 0;
    let matchedDistinct = 0;
    for (const qt of uniqueQueryTokens) {
      const tf = termCounts.get(qt) ?? 0;
      if (tf > 0) {
        matchedDistinct++;
        const df = docFreq.get(qt) ?? 1;
        const idf = Math.log(1 + (totalChunks - df + 0.5) / (df + 0.5));
        const normTf = (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (tokens.length / 200)));
        score += idf * normTf;
      }
    }

    if (matchedDistinct > 0 && score > 0) {
      // Normalize onto comparable scale with Postgres ts_rank_cd
      const coverageBoost = matchedDistinct / uniqueQueryTokens.length;
      ftsScored.push({
        id: chunk.id,
        score: Number(((score / 12) * (1 + coverageBoost)).toFixed(6)),
      });
    }
  }

  ftsScored.sort((a, b) => b.score - a.score);
  const ftsRankMap = new Map<string, { rank: number; score: number }>();
  ftsScored.slice(0, Math.max(params.matchCount * 4, 20)).forEach((item, idx) => {
    ftsRankMap.set(item.id, { rank: idx + 1, score: item.score });
  });

  const hasVectors =
    params.queryEmbedding !== null &&
    params.chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length === 384);

  const secondRankMap = new Map<string, { rank: number; sim: number }>();

  if (hasVectors && params.queryEmbedding) {
    const vecScored = params.chunks
      .filter((c) => Array.isArray(c.embedding) && c.embedding.length === 384)
      .map((c) => ({
        id: c.id,
        sim: cosineSimilarity(c.embedding as number[], params.queryEmbedding as number[]),
      }))
      .sort((a, b) => b.sim - a.sim);

    vecScored.slice(0, Math.max(params.matchCount * 4, 20)).forEach((item, idx) => {
      secondRankMap.set(item.id, { rank: idx + 1, sim: item.sim });
    });
  } else {
    const trgmScored = params.chunks
      .map((c) => ({
        id: c.id,
        sim: trigramSimilarity(`${c.section_heading} ${c.content}`, params.queryText),
      }))
      .filter((x) => x.sim > 0.02)
      .sort((a, b) => b.sim - a.sim);

    trgmScored.slice(0, Math.max(params.matchCount * 4, 20)).forEach((item, idx) => {
      secondRankMap.set(item.id, { rank: idx + 1, sim: item.sim });
    });
  }

  const candidateIds = new Set<string>([
    ...ftsRankMap.keys(),
    ...secondRankMap.keys(),
  ]);

  const chunkById = new Map(params.chunks.map((c) => [c.id, c]));
  const fused: RetrievedChunk[] = [];

  for (const id of candidateIds) {
    const chunk = chunkById.get(id);
    if (!chunk) continue;
    const fts = ftsRankMap.get(id);
    const sec = secondRankMap.get(id);

    const rrf =
      (fts ? 1.0 / (params.rrfK + fts.rank) : 0.0) +
      (sec ? 1.0 / (params.rrfK + sec.rank) : 0.0);

    fused.push({
      id: chunk.id,
      doc_id: chunk.doc_id,
      doc_title: chunk.doc_title,
      section_heading: chunk.section_heading,
      content: chunk.content,
      token_estimate: chunk.token_estimate,
      fts_rank: fts ? fts.rank : null,
      fts_score: fts ? fts.score : 0,
      vector_rank: hasVectors && sec ? sec.rank : null,
      similarity_score: sec ? Number(sec.sim.toFixed(4)) : 0,
      rrf_score: Number(rrf.toFixed(6)),
      retrieval_mode: hasVectors ? "hybrid_rrf" : "fts_only",
    });
  }

  fused.sort(
    (a, b) =>
      b.rrf_score - a.rrf_score ||
      b.fts_score - a.fts_score ||
      b.similarity_score - a.similarity_score
  );

  return fused.slice(0, params.matchCount);
}

// ============================================================================
// Repository Public API (Supabase Primary -> Local Store Fallback)
// ============================================================================

export function getStorageBackendMode(): "supabase" | "local_fallback" {
  return isSupabaseConfigured() ? "supabase" : "local_fallback";
}

export async function listWorkspaces(): Promise<WorkspaceRow[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("workspaces")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Supabase listWorkspaces failed: ${error.message}`);
    return (data ?? []) as WorkspaceRow[];
  }

  const db = readLocalDb();
  return [...db.workspaces].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
}

export async function getWorkspaceById(
  workspaceId: string
): Promise<WorkspaceRow | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("workspaces")
      .select("*")
      .eq("id", workspaceId)
      .maybeSingle();
    if (error) throw new Error(`Supabase getWorkspaceById failed: ${error.message}`);
    return (data as WorkspaceRow | null) ?? null;
  }

  const db = readLocalDb();
  return db.workspaces.find((w) => w.id === workspaceId) ?? null;
}

export async function createWorkspace(input: {
  name: string;
  company_profile: string;
  is_demo?: boolean;
}): Promise<WorkspaceRow> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("workspaces")
      .insert({
        name: input.name,
        company_profile: input.company_profile,
        is_demo: Boolean(input.is_demo),
      })
      .select("*")
      .single();
    if (error) throw new Error(`Supabase createWorkspace failed: ${error.message}`);
    return data as WorkspaceRow;
  }

  const db = readLocalDb();
  const row: WorkspaceRow = {
    id: randomUUID(),
    name: input.name,
    company_profile: input.company_profile,
    is_demo: Boolean(input.is_demo),
    created_at: new Date().toISOString(),
  };
  db.workspaces.push(row);
  writeLocalDb(db);
  return row;
}

export async function listKnowledgeDocsWithStats(
  workspaceId: string
): Promise<KnowledgeDocWithStats[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data: docs, error: docsErr } = await supabase
      .from("knowledge_docs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });
    if (docsErr) throw new Error(`Supabase knowledge_docs query failed: ${docsErr.message}`);

    const { data: chunks, error: chunksErr } = await supabase
      .from("doc_chunks")
      .select("doc_id, token_estimate, embedding")
      .eq("workspace_id", workspaceId);
    if (chunksErr) throw new Error(`Supabase doc_chunks stats failed: ${chunksErr.message}`);

    const statsByDoc = new Map<
      string,
      { count: number; embedded: number; tokens: number }
    >();
    for (const ch of chunks ?? []) {
      const rec = statsByDoc.get(ch.doc_id) ?? {
        count: 0,
        embedded: 0,
        tokens: 0,
      };
      rec.count += 1;
      if (ch.embedding !== null && ch.embedding !== undefined) {
        rec.embedded += 1;
      }
      rec.tokens += Number(ch.token_estimate ?? 0);
      statsByDoc.set(ch.doc_id, rec);
    }

    return ((docs ?? []) as KnowledgeDocRow[]).map((doc) => {
      const st = statsByDoc.get(doc.id) ?? { count: 0, embedded: 0, tokens: 0 };
      return {
        ...doc,
        chunk_count: st.count,
        embedded_chunk_count: st.embedded,
        total_tokens_estimate: st.tokens,
      };
    });
  }

  const db = readLocalDb();
  const docs = db.knowledge_docs
    .filter((d) => d.workspace_id === workspaceId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  return docs.map((doc) => {
    const dChunks = db.doc_chunks.filter((c) => c.doc_id === doc.id);
    return {
      ...doc,
      chunk_count: dChunks.length,
      embedded_chunk_count: dChunks.filter((c) => Array.isArray(c.embedding))
        .length,
      total_tokens_estimate: dChunks.reduce(
        (acc, c) => acc + c.token_estimate,
        0
      ),
    };
  });
}

export async function listChunksForWorkspace(
  workspaceId: string
): Promise<Omit<DocChunkRow, "embedding">[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("doc_chunks")
      .select(
        "id, doc_id, workspace_id, doc_title, section_heading, content, token_estimate"
      )
      .eq("workspace_id", workspaceId);
    if (error) throw new Error(`Supabase listChunks failed: ${error.message}`);
    return (data ?? []) as Omit<DocChunkRow, "embedding">[];
  }

  const db = readLocalDb();
  return db.doc_chunks
    .filter((c) => c.workspace_id === workspaceId)
    .map(({ embedding: _emb, ...rest }) => {
      void _emb;
      return rest;
    });
}

export async function upsertKnowledgeDocAndChunks(input: {
  workspace_id: string;
  title: string;
  category: DocCategory;
  raw_markdown: string;
  content_hash: string;
  chunks: {
    doc_title: string;
    section_heading: string;
    content: string;
    token_estimate: number;
    embedding: number[] | null;
  }[];
}): Promise<{ doc: KnowledgeDocRow; chunkCount: number; embeddedCount: number }> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();

    // Replace existing doc with same title in this workspace if re-uploaded
    const { data: existing } = await supabase
      .from("knowledge_docs")
      .select("id")
      .eq("workspace_id", input.workspace_id)
      .eq("title", input.title)
      .maybeSingle();

    if (existing?.id) {
      await supabase.from("knowledge_docs").delete().eq("id", existing.id);
    }

    const { data: doc, error: docErr } = await supabase
      .from("knowledge_docs")
      .insert({
        workspace_id: input.workspace_id,
        title: input.title,
        category: input.category,
        raw_markdown: input.raw_markdown,
        content_hash: input.content_hash,
      })
      .select("*")
      .single();

    if (docErr || !doc) {
      throw new Error(`Supabase insert knowledge_doc failed: ${docErr?.message}`);
    }

    if (input.chunks.length > 0) {
      const chunkPayload = input.chunks.map((ch) => ({
        doc_id: doc.id,
        workspace_id: input.workspace_id,
        doc_title: ch.doc_title,
        section_heading: ch.section_heading,
        content: ch.content,
        token_estimate: ch.token_estimate,
        embedding: ch.embedding ? `[${ch.embedding.join(",")}]` : null,
      }));

      const { error: chErr } = await supabase
        .from("doc_chunks")
        .insert(chunkPayload);
      if (chErr) {
        throw new Error(`Supabase insert doc_chunks failed: ${chErr.message}`);
      }
    }

    return {
      doc: doc as KnowledgeDocRow,
      chunkCount: input.chunks.length,
      embeddedCount: input.chunks.filter((c) => c.embedding !== null).length,
    };
  }

  const db = readLocalDb();
  const prevDoc = db.knowledge_docs.find(
    (d) => d.workspace_id === input.workspace_id && d.title === input.title
  );
  if (prevDoc) {
    db.knowledge_docs = db.knowledge_docs.filter((d) => d.id !== prevDoc.id);
    db.doc_chunks = db.doc_chunks.filter((c) => c.doc_id !== prevDoc.id);
  }

  const doc: KnowledgeDocRow = {
    id: randomUUID(),
    workspace_id: input.workspace_id,
    title: input.title,
    category: input.category,
    raw_markdown: input.raw_markdown,
    content_hash: input.content_hash,
    created_at: new Date().toISOString(),
  };
  db.knowledge_docs.push(doc);

  for (const ch of input.chunks) {
    db.doc_chunks.push({
      id: randomUUID(),
      doc_id: doc.id,
      workspace_id: input.workspace_id,
      doc_title: ch.doc_title,
      section_heading: ch.section_heading,
      content: ch.content,
      token_estimate: ch.token_estimate,
      embedding: ch.embedding,
    });
  }

  writeLocalDb(db);
  return {
    doc,
    chunkCount: input.chunks.length,
    embeddedCount: input.chunks.filter((c) => c.embedding !== null).length,
  };
}

export async function deleteKnowledgeDoc(
  workspaceId: string,
  docId: string
): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { error } = await supabase
      .from("knowledge_docs")
      .delete()
      .eq("id", docId)
      .eq("workspace_id", workspaceId);
    if (error) throw new Error(`Supabase deleteKnowledgeDoc failed: ${error.message}`);
    return;
  }

  const db = readLocalDb();
  db.knowledge_docs = db.knowledge_docs.filter(
    (d) => !(d.id === docId && d.workspace_id === workspaceId)
  );
  db.doc_chunks = db.doc_chunks.filter(
    (c) => !(c.doc_id === docId && c.workspace_id === workspaceId)
  );
  writeLocalDb(db);
}

export async function matchDocChunksHybrid(params: {
  workspaceId: string;
  queryText: string;
  queryEmbedding: number[] | null;
  matchCount?: number;
  rrfK?: number;
}): Promise<RetrievedChunk[]> {
  const matchCount = params.matchCount ?? 3;
  const rrfK = params.rrfK ?? 50;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const rpcArgs: Record<string, unknown> = {
      p_workspace_id: params.workspaceId,
      p_query_text: params.queryText,
      p_query_embedding: params.queryEmbedding
        ? `[${params.queryEmbedding.join(",")}]`
        : null,
      p_match_count: matchCount,
      p_rrf_k: rrfK,
    };

    const { data, error } = await supabase.rpc(
      "match_doc_chunks_hybrid",
      rpcArgs
    );

    if (error) {
      throw new Error(
        `Supabase RPC match_doc_chunks_hybrid failed: ${error.message}`
      );
    }

    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      doc_id: String(row.doc_id),
      doc_title: String(row.doc_title ?? ""),
      section_heading: String(row.section_heading ?? ""),
      content: String(row.content ?? ""),
      token_estimate: Number(row.token_estimate ?? 0),
      fts_rank: row.fts_rank !== null && row.fts_rank !== undefined ? Number(row.fts_rank) : null,
      fts_score: Number(row.fts_score ?? 0),
      vector_rank:
        row.vector_rank !== null && row.vector_rank !== undefined
          ? Number(row.vector_rank)
          : null,
      similarity_score: Number(row.similarity_score ?? 0),
      rrf_score: Number(row.rrf_score ?? 0),
      retrieval_mode:
        row.retrieval_mode === "hybrid_rrf" ? "hybrid_rrf" : "fts_only",
    }));
  }

  const db = readLocalDb();
  const wsChunks = db.doc_chunks.filter(
    (c) => c.workspace_id === params.workspaceId
  );
  return runLocalHybridRrf({
    chunks: wsChunks,
    queryText: params.queryText,
    queryEmbedding: params.queryEmbedding,
    matchCount,
    rrfK,
  });
}

export async function createAuditRunWithItems(input: {
  workspace_id: string;
  name: string;
  source_filename: string;
  questions: {
    control_id: string;
    domain: string;
    question_text: string;
  }[];
}): Promise<{ run: AuditRunRow; items: AuditItemRow[] }> {
  const total = input.questions.length;
  const baselineMinutes = total * 15;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data: run, error: runErr } = await supabase
      .from("audit_runs")
      .insert({
        workspace_id: input.workspace_id,
        name: input.name,
        source_filename: input.source_filename,
        status: "draft",
        total_questions: total,
        manual_baseline_minutes: baselineMinutes,
      })
      .select("*")
      .single();

    if (runErr || !run) {
      throw new Error(`Supabase insert audit_run failed: ${runErr?.message}`);
    }

    const itemPayload = input.questions.map((q, idx) => ({
      run_id: run.id,
      sort_order: idx,
      control_id: q.control_id,
      domain: q.domain,
      question_text: q.question_text,
      agent_status: "PENDING",
      human_status: "UNREVIEWED",
    }));

    const { data: items, error: itemsErr } = await supabase
      .from("audit_items")
      .insert(itemPayload)
      .select("*")
      .order("sort_order", { ascending: true });

    if (itemsErr) {
      throw new Error(`Supabase insert audit_items failed: ${itemsErr.message}`);
    }

    return {
      run: normalizeAuditRunRow(run as Record<string, unknown>),
      items: ((items ?? []) as Record<string, unknown>[]).map(normalizeAuditItemRow),
    };
  }

  const db = readLocalDb();
  const run: AuditRunRow = {
    id: randomUUID(),
    workspace_id: input.workspace_id,
    name: input.name,
    source_filename: input.source_filename,
    status: "draft",
    total_questions: total,
    supported_count: 0,
    partial_count: 0,
    unsupported_count: 0,
    conflicting_count: 0,
    resolved_human_count: 0,
    total_prompt_tokens: 0,
    total_completion_tokens: 0,
    manual_baseline_minutes: baselineMinutes,
    actual_review_seconds: 0,
    created_at: new Date().toISOString(),
  };
  db.audit_runs.push(run);

  const items: AuditItemRow[] = input.questions.map((q, idx) => ({
    id: randomUUID(),
    run_id: run.id,
    sort_order: idx,
    control_id: q.control_id,
    domain: q.domain,
    question_text: q.question_text,
    agent_status: "PENDING",
    draft_answer: "",
    confidence_score: 0,
    verified_claims: [],
    missing_evidence: [],
    citations: [],
    challenge_prompt: null,
    human_status: "UNREVIEWED",
    final_answer: null,
    human_rationale: null,
    target_quarter: null,
    reviewed_at: null,
    model_used: null,
    retrieval_mode: null,
    prompt_tokens: 0,
    completion_tokens: 0,
    latency_ms: 0,
    created_at: new Date().toISOString(),
  }));

  db.audit_items.push(...items);
  writeLocalDb(db);
  return { run, items };
}

function normalizeAuditRunRow(raw: Record<string, unknown>): AuditRunRow {
  return {
    id: String(raw.id),
    workspace_id: String(raw.workspace_id),
    name: String(raw.name ?? ""),
    source_filename: String(raw.source_filename ?? "questionnaire.csv"),
    status: (raw.status as AuditRunStatus) ?? "draft",
    total_questions: Number(raw.total_questions ?? 0),
    supported_count: Number(raw.supported_count ?? 0),
    partial_count: Number(raw.partial_count ?? 0),
    unsupported_count: Number(raw.unsupported_count ?? 0),
    conflicting_count: Number(raw.conflicting_count ?? 0),
    resolved_human_count: Number(raw.resolved_human_count ?? 0),
    total_prompt_tokens: Number(raw.total_prompt_tokens ?? 0),
    total_completion_tokens: Number(raw.total_completion_tokens ?? 0),
    manual_baseline_minutes: Number(raw.manual_baseline_minutes ?? 0),
    actual_review_seconds: Number(raw.actual_review_seconds ?? 0),
    created_at: String(raw.created_at ?? new Date().toISOString()),
  };
}

function normalizeAuditItemRow(raw: Record<string, unknown>): AuditItemRow {
  return {
    id: String(raw.id),
    run_id: String(raw.run_id),
    sort_order: Number(raw.sort_order ?? 0),
    control_id: String(raw.control_id ?? ""),
    domain: String(raw.domain ?? "General"),
    question_text: String(raw.question_text ?? ""),
    agent_status: (raw.agent_status as AgentStatus) ?? "PENDING",
    draft_answer: String(raw.draft_answer ?? ""),
    confidence_score: Number(raw.confidence_score ?? 0),
    verified_claims: Array.isArray(raw.verified_claims)
      ? (raw.verified_claims as string[])
      : [],
    missing_evidence: Array.isArray(raw.missing_evidence)
      ? (raw.missing_evidence as string[])
      : [],
    citations: Array.isArray(raw.citations)
      ? (raw.citations as AuditItemRow["citations"])
      : [],
    challenge_prompt:
      raw.challenge_prompt !== null && raw.challenge_prompt !== undefined
        ? String(raw.challenge_prompt)
        : null,
    human_status: (raw.human_status as HumanStatus) ?? "UNREVIEWED",
    final_answer:
      raw.final_answer !== null && raw.final_answer !== undefined
        ? String(raw.final_answer)
        : null,
    human_rationale:
      raw.human_rationale !== null && raw.human_rationale !== undefined
        ? String(raw.human_rationale)
        : null,
    target_quarter:
      raw.target_quarter !== null && raw.target_quarter !== undefined
        ? String(raw.target_quarter)
        : null,
    reviewed_at:
      raw.reviewed_at !== null && raw.reviewed_at !== undefined
        ? String(raw.reviewed_at)
        : null,
    model_used:
      raw.model_used !== null && raw.model_used !== undefined
        ? String(raw.model_used)
        : null,
    retrieval_mode:
      raw.retrieval_mode !== null && raw.retrieval_mode !== undefined
        ? (raw.retrieval_mode as RetrievalMode)
        : null,
    prompt_tokens: Number(raw.prompt_tokens ?? 0),
    completion_tokens: Number(raw.completion_tokens ?? 0),
    latency_ms: Number(raw.latency_ms ?? 0),
    created_at: raw.created_at ? String(raw.created_at) : undefined,
  };
}

export async function listAuditRunsForWorkspace(
  workspaceId: string
): Promise<AuditRunRow[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_runs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Supabase listAuditRuns failed: ${error.message}`);
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeAuditRunRow);
  }

  const db = readLocalDb();
  return db.audit_runs
    .filter((r) => r.workspace_id === workspaceId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getAuditRunById(
  runId: string
): Promise<AuditRunRow | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_runs")
      .select("*")
      .eq("id", runId)
      .maybeSingle();
    if (error) throw new Error(`Supabase getAuditRunById failed: ${error.message}`);
    return data ? normalizeAuditRunRow(data as Record<string, unknown>) : null;
  }

  const db = readLocalDb();
  return db.audit_runs.find((r) => r.id === runId) ?? null;
}

export async function listAuditItemsForRun(
  runId: string
): Promise<AuditItemRow[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_items")
      .select("*")
      .eq("run_id", runId)
      .order("sort_order", { ascending: true });
    if (error) throw new Error(`Supabase listAuditItems failed: ${error.message}`);
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeAuditItemRow);
  }

  const db = readLocalDb();
  return db.audit_items
    .filter((i) => i.run_id === runId)
    .sort((a, b) => a.sort_order - b.sort_order);
}

export async function getAuditItemById(
  itemId: string
): Promise<AuditItemRow | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_items")
      .select("*")
      .eq("id", itemId)
      .maybeSingle();
    if (error) throw new Error(`Supabase getAuditItemById failed: ${error.message}`);
    return data ? normalizeAuditItemRow(data as Record<string, unknown>) : null;
  }

  const db = readLocalDb();
  return db.audit_items.find((i) => i.id === itemId) ?? null;
}

export async function listAuditDecisionsForRun(
  runId: string
): Promise<AuditDecisionRow[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_decisions")
      .select("*")
      .eq("run_id", runId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Supabase listAuditDecisions failed: ${error.message}`);
    return (data ?? []) as AuditDecisionRow[];
  }

  const db = readLocalDb();
  return db.audit_decisions
    .filter((d) => d.run_id === runId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function recomputeAuditRunRollups(
  runId: string,
  additionalReviewSeconds = 0
): Promise<AuditRunRow> {
  const items = await listAuditItemsForRun(runId);
  const gate = computeExportGateSummary(items);

  const totalPromptTokens = items.reduce((s, i) => s + (i.prompt_tokens ?? 0), 0);
  const totalCompletionTokens = items.reduce(
    (s, i) => s + (i.completion_tokens ?? 0),
    0
  );

  let status: AuditRunStatus = "draft";
  if (items.length > 0) {
    if (gate.pendingCount === items.length) {
      status = "draft";
    } else if (gate.pendingCount > 0) {
      status = "running";
    } else if (gate.unresolvedGatedCount > 0) {
      status = "needs_review";
    } else {
      status = "ready_to_export";
    }
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const existing = await getAuditRunById(runId);
    const nextReviewSecs =
      (existing?.actual_review_seconds ?? 0) + Math.max(0, additionalReviewSeconds);

    const { data, error } = await supabase
      .from("audit_runs")
      .update({
        status,
        total_questions: items.length,
        supported_count: gate.supportedCount,
        partial_count: gate.partialCount,
        unsupported_count: gate.unsupportedCount,
        conflicting_count: gate.conflictingCount,
        resolved_human_count: gate.humanVerifiedTotalCount,
        total_prompt_tokens: totalPromptTokens,
        total_completion_tokens: totalCompletionTokens,
        actual_review_seconds: nextReviewSecs,
      })
      .eq("id", runId)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Supabase recomputeAuditRunRollups failed: ${error?.message}`);
    }
    return normalizeAuditRunRow(data as Record<string, unknown>);
  }

  const db = readLocalDb();
  const idx = db.audit_runs.findIndex((r) => r.id === runId);
  if (idx === -1) {
    throw new Error(`Audit run ${runId} not found.`);
  }

  const current = db.audit_runs[idx];
  const updated: AuditRunRow = {
    ...current,
    status,
    total_questions: items.length,
    supported_count: gate.supportedCount,
    partial_count: gate.partialCount,
    unsupported_count: gate.unsupportedCount,
    conflicting_count: gate.conflictingCount,
    resolved_human_count: gate.humanVerifiedTotalCount,
    total_prompt_tokens: totalPromptTokens,
    total_completion_tokens: totalCompletionTokens,
    actual_review_seconds:
      current.actual_review_seconds + Math.max(0, additionalReviewSeconds),
  };
  db.audit_runs[idx] = updated;
  writeLocalDb(db);
  return updated;
}

export async function saveAgentEvaluationForItem(
  itemId: string,
  patch: {
    agent_status: Exclude<AgentStatus, "PENDING">;
    draft_answer: string;
    confidence_score: number;
    verified_claims: string[];
    missing_evidence: string[];
    citations: AuditItemRow["citations"];
    challenge_prompt: string | null;
    model_used: string;
    retrieval_mode: RetrievalMode;
    prompt_tokens: number;
    completion_tokens: number;
    latency_ms: number;
  }
): Promise<{ item: AuditItemRow; run: AuditRunRow }> {
  // If agent marks SUPPORTED and human hasn't overridden, set final_answer to draft_answer
  const autoFinalAnswer =
    patch.agent_status === "SUPPORTED" ? patch.draft_answer : null;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_items")
      .update({
        agent_status: patch.agent_status,
        draft_answer: patch.draft_answer,
        confidence_score: patch.confidence_score,
        verified_claims: patch.verified_claims,
        missing_evidence: patch.missing_evidence,
        citations: patch.citations,
        challenge_prompt: patch.challenge_prompt,
        human_status: "UNREVIEWED",
        final_answer: autoFinalAnswer,
        human_rationale: null,
        target_quarter: null,
        reviewed_at: null,
        model_used: patch.model_used,
        retrieval_mode: patch.retrieval_mode,
        prompt_tokens: patch.prompt_tokens,
        completion_tokens: patch.completion_tokens,
        latency_ms: patch.latency_ms,
      })
      .eq("id", itemId)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Supabase saveAgentEvaluationForItem failed: ${error?.message}`);
    }

    const normalized = normalizeAuditItemRow(data as Record<string, unknown>);
    const run = await recomputeAuditRunRollups(normalized.run_id);
    return { item: normalized, run };
  }

  const db = readLocalDb();
  const idx = db.audit_items.findIndex((i) => i.id === itemId);
  if (idx === -1) {
    throw new Error(`Audit item ${itemId} not found.`);
  }

  const updated: AuditItemRow = {
    ...db.audit_items[idx],
    agent_status: patch.agent_status,
    draft_answer: patch.draft_answer,
    confidence_score: patch.confidence_score,
    verified_claims: patch.verified_claims,
    missing_evidence: patch.missing_evidence,
    citations: patch.citations,
    challenge_prompt: patch.challenge_prompt,
    human_status: "UNREVIEWED",
    final_answer: autoFinalAnswer,
    human_rationale: null,
    target_quarter: null,
    reviewed_at: null,
    model_used: patch.model_used,
    retrieval_mode: patch.retrieval_mode,
    prompt_tokens: patch.prompt_tokens,
    completion_tokens: patch.completion_tokens,
    latency_ms: patch.latency_ms,
  };

  db.audit_items[idx] = updated;
  writeLocalDb(db);
  const run = await recomputeAuditRunRollups(updated.run_id);
  return { item: updated, run };
}

export async function saveHumanCheckpointDecision(input: {
  item_id: string;
  workspace_id: string;
  decision_type: Exclude<HumanStatus, "UNREVIEWED">;
  final_answer: string;
  rationale: string;
  target_quarter: string | null;
  promoted_to_policy: boolean;
  promoted_doc_id: string | null;
  review_duration_seconds: number;
}): Promise<{
  item: AuditItemRow;
  run: AuditRunRow;
  decision: AuditDecisionRow;
}> {
  const existingItem = await getAuditItemById(input.item_id);
  if (!existingItem) {
    throw new Error(`Audit item ${input.item_id} not found.`);
  }

  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseServerClient();
    const { data: itemData, error: itemErr } = await supabase
      .from("audit_items")
      .update({
        human_status: input.decision_type,
        final_answer: input.final_answer.trim(),
        human_rationale: input.rationale.trim(),
        target_quarter: input.target_quarter?.trim() || null,
        reviewed_at: nowIso,
      })
      .eq("id", input.item_id)
      .select("*")
      .single();

    if (itemErr || !itemData) {
      throw new Error(`Supabase update audit_item decision failed: ${itemErr?.message}`);
    }

    const { data: decData, error: decErr } = await supabase
      .from("audit_decisions")
      .insert({
        run_id: existingItem.run_id,
        item_id: existingItem.id,
        workspace_id: input.workspace_id,
        previous_agent_status: existingItem.agent_status,
        decision_type: input.decision_type,
        final_answer: input.final_answer.trim(),
        rationale: input.rationale.trim(),
        target_quarter: input.target_quarter?.trim() || null,
        promoted_to_policy: input.promoted_to_policy,
        promoted_doc_id: input.promoted_doc_id,
        review_duration_seconds: Math.max(1, input.review_duration_seconds),
      })
      .select("*")
      .single();

    if (decErr || !decData) {
      throw new Error(`Supabase insert audit_decision failed: ${decErr?.message}`);
    }

    const updatedItem = normalizeAuditItemRow(itemData as Record<string, unknown>);
    const updatedRun = await recomputeAuditRunRollups(
      updatedItem.run_id,
      Math.max(1, input.review_duration_seconds)
    );

    return {
      item: updatedItem,
      run: updatedRun,
      decision: decData as AuditDecisionRow,
    };
  }

  const db = readLocalDb();
  const idx = db.audit_items.findIndex((i) => i.id === input.item_id);
  if (idx === -1) {
    throw new Error(`Audit item ${input.item_id} not found.`);
  }

  const updatedItem: AuditItemRow = {
    ...db.audit_items[idx],
    human_status: input.decision_type,
    final_answer: input.final_answer.trim(),
    human_rationale: input.rationale.trim(),
    target_quarter: input.target_quarter?.trim() || null,
    reviewed_at: nowIso,
  };
  db.audit_items[idx] = updatedItem;

  const decision: AuditDecisionRow = {
    id: randomUUID(),
    run_id: updatedItem.run_id,
    item_id: updatedItem.id,
    workspace_id: input.workspace_id,
    previous_agent_status: existingItem.agent_status,
    decision_type: input.decision_type,
    final_answer: input.final_answer.trim(),
    rationale: input.rationale.trim(),
    target_quarter: input.target_quarter?.trim() || null,
    promoted_to_policy: input.promoted_to_policy,
    promoted_doc_id: input.promoted_doc_id,
    review_duration_seconds: Math.max(1, input.review_duration_seconds),
    created_at: nowIso,
  };
  db.audit_decisions.push(decision);
  writeLocalDb(db);

  const updatedRun = await recomputeAuditRunRollups(
    updatedItem.run_id,
    Math.max(1, input.review_duration_seconds)
  );

  return {
    item: updatedItem,
    run: updatedRun,
    decision,
  };
}
