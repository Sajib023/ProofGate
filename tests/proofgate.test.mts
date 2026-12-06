import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chunkMarkdownDocument,
  parseQuestionnaireCsv,
} from "../lib/chunker.ts";
import {
  findGroundedSubstring,
  verifyCitationsAndEnforceGuardrail,
} from "../lib/citation-verifier.ts";
import { buildGatedExportResult } from "../lib/exporter.ts";
import {
  KESTREL_CAIQ_LITE_CSV,
  KESTREL_SEED_DOCS,
} from "../lib/seed-data.ts";
import type {
  AuditItemRow,
  AuditRunRow,
  RetrievedChunk,
  WorkspaceRow,
} from "../lib/types.ts";

describe("Stage 1: Deterministic Chunker & CSV Parser", () => {
  it("chunks all 4 Kestrel Cloud Markdown docs under 350 words while preserving headings", () => {
    for (const doc of KESTREL_SEED_DOCS) {
      const { chunks } = chunkMarkdownDocument(doc.raw_markdown, doc.title);
      assert.ok(chunks.length >= 2, `Expected multiple chunks for ${doc.title}`);
      for (const ch of chunks) {
        assert.ok(
          ch.word_count <= 350,
          `Chunk in ${doc.title} exceeded 350-word gte-small limit (${ch.word_count})`
        );
        assert.ok(ch.section_heading.length > 0);
        assert.ok(ch.token_estimate > 0 && ch.token_estimate < 512);
      }
    }
  });

  it("parses the 20-question CSA CAIQ Lite CSV cleanly", () => {
    const questions = parseQuestionnaireCsv(KESTREL_CAIQ_LITE_CSV);
    assert.equal(questions.length, 20);
    assert.equal(questions[0].control_id, "EKM-01");
    assert.equal(questions[19].control_id, "GRC-01");
  });
});

describe("Stage 3 Guardrail: Deterministic Citation Verifier", () => {
  const sampleChunks: RetrievedChunk[] = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      doc_id: "doc-01",
      doc_title: "01-security-architecture.md",
      section_heading: "2. Cryptographic Controls in Transit",
      content:
        "All external client API traffic, webhook deliveries, and browser sessions enforce TLS 1.3 with AEAD cipher suites. HTTP Strict Transport Security (HSTS) is enforced across all domains.",
      token_estimate: 42,
      fts_rank: 1,
      fts_score: 0.28,
      vector_rank: 1,
      similarity_score: 0.89,
      rrf_score: 0.0392,
      retrieval_mode: "hybrid_rrf",
    },
  ];

  it("preserves SUPPORTED when chunk_id is in top-3 and exact_quote is verbatim", () => {
    const res = verifyCitationsAndEnforceGuardrail(
      {
        status: "SUPPORTED",
        confidence: 0.94,
        draft_answer: "TLS 1.3 and HSTS are enforced for all external traffic.",
        verified_claims: ["TLS 1.3 enforced", "HSTS enforced"],
        missing_evidence: [],
        citations: [
          {
            chunk_id: "11111111-1111-4111-8111-111111111111",
            doc_title: "01-security-architecture.md",
            section_heading: "2. Cryptographic Controls in Transit",
            exact_quote:
              "All external client API traffic, webhook deliveries, and browser sessions enforce TLS 1.3 with AEAD cipher suites.",
          },
        ],
        founder_challenge_prompt: null,
      },
      sampleChunks
    );

    assert.equal(res.status, "SUPPORTED");
    assert.equal(res.guardrail_triggered, false);
    assert.equal(res.citations.length, 1);
    assert.ok(
      findGroundedSubstring(sampleChunks[0].content, res.citations[0].quote)
    );
  });

  it("downgrades SUPPORTED to PARTIAL and flags Citation verification failed when quote is fabricated", () => {
    const res = verifyCitationsAndEnforceGuardrail(
      {
        status: "SUPPORTED",
        confidence: 0.91,
        draft_answer: "Keys are rotated automatically every 90 days.",
        verified_claims: ["90-day key rotation"],
        missing_evidence: [],
        citations: [
          {
            chunk_id: "11111111-1111-4111-8111-111111111111",
            doc_title: "01-security-architecture.md",
            section_heading: "2. Cryptographic Controls in Transit",
            exact_quote:
              "All KMS encryption keys are automatically rotated every 90 calendar days.",
          },
        ],
        founder_challenge_prompt: null,
      },
      sampleChunks
    );

    assert.equal(res.status, "PARTIAL");
    assert.equal(res.guardrail_triggered, true);
    assert.equal(res.citations.length, 0);
    assert.ok(
      res.missing_evidence.some((m) =>
        m.includes("Citation verification failed")
      )
    );
    assert.ok(res.founder_challenge_prompt && res.founder_challenge_prompt.length > 10);
  });

  it("downgrades SUPPORTED to PARTIAL when chunk_id is hallucinated outside retrieved top-3", () => {
    const res = verifyCitationsAndEnforceGuardrail(
      {
        status: "SUPPORTED",
        confidence: 0.88,
        draft_answer: "TLS 1.3 is enforced.",
        verified_claims: ["TLS 1.3"],
        missing_evidence: [],
        citations: [
          {
            chunk_id: "99999999-9999-4999-8999-999999999999",
            doc_title: "01-security-architecture.md",
            section_heading: "2. Cryptographic Controls in Transit",
            exact_quote:
              "All external client API traffic, webhook deliveries, and browser sessions enforce TLS 1.3",
          },
        ],
        founder_challenge_prompt: null,
      },
      sampleChunks
    );

    assert.equal(res.status, "PARTIAL");
    assert.equal(res.guardrail_triggered, true);
    assert.equal(res.citations.length, 0);
  });
});

describe("Stage 5: Server-Side Export Lock (HTTP 409 Conflict vs 200 Unlocked)", () => {
  const workspace: WorkspaceRow = {
    id: "ws-1",
    name: "Kestrel Cloud",
    company_profile: "Synthetic B2B SaaS",
    is_demo: true,
    created_at: "2026-11-26T00:00:00.000Z",
  };

  const run: AuditRunRow = {
    id: "run-1",
    workspace_id: "ws-1",
    name: "CSA CAIQ Lite",
    source_filename: "caiq.csv",
    status: "needs_review",
    total_questions: 2,
    supported_count: 1,
    partial_count: 1,
    unsupported_count: 0,
    conflicting_count: 0,
    resolved_human_count: 0,
    total_prompt_tokens: 800,
    total_completion_tokens: 220,
    manual_baseline_minutes: 30,
    actual_review_seconds: 0,
    created_at: "2026-11-26T00:00:00.000Z",
  };

  const baseItems: AuditItemRow[] = [
    {
      id: "item-1",
      run_id: "run-1",
      sort_order: 0,
      control_id: "EKM-01",
      domain: "Encryption",
      question_text: "Is TLS 1.3 enforced?",
      agent_status: "SUPPORTED",
      draft_answer: "Yes, TLS 1.3 is enforced.",
      confidence_score: 0.95,
      verified_claims: ["TLS 1.3 enforced"],
      missing_evidence: [],
      citations: [
        {
          chunk_id: "c1",
          doc_title: "01-security-architecture.md",
          section_heading: "Transit",
          quote: "enforce TLS 1.3",
          rrf_score: 0.038,
        },
      ],
      challenge_prompt: null,
      human_status: "UNREVIEWED",
      final_answer: "Yes, TLS 1.3 is enforced.",
      human_rationale: null,
      target_quarter: null,
      reviewed_at: null,
      model_used: "openai/gpt-oss-20b",
      retrieval_mode: "fts_only",
      prompt_tokens: 410,
      completion_tokens: 110,
      latency_ms: 620,
    },
    {
      id: "item-2",
      run_id: "run-1",
      sort_order: 1,
      control_id: "EKM-02",
      domain: "Encryption",
      question_text: "Is AES-256 enforced with annual key rotation?",
      agent_status: "PARTIAL",
      draft_answer: "AES-256 is used, but key rotation schedule is undocumented.",
      confidence_score: 0.72,
      verified_claims: ["AES-256 via AWS KMS"],
      missing_evidence: ["Annual key rotation schedule undocumented"],
      citations: [],
      challenge_prompt: "Will you commit to annual KMS key rotation?",
      human_status: "UNREVIEWED",
      final_answer: null,
      human_rationale: null,
      target_quarter: null,
      reviewed_at: null,
      model_used: "openai/gpt-oss-20b",
      retrieval_mode: "fts_only",
      prompt_tokens: 390,
      completion_tokens: 110,
      latency_ms: 590,
    },
  ];

  it("blocks export with HTTP 409 Conflict and exact unresolved count when gated items exist", () => {
    const locked = buildGatedExportResult({
      workspace,
      run,
      items: baseItems,
      decisions: [],
      format: "csv",
    });

    assert.equal(locked.ok, false);
    if (!locked.ok) {
      assert.equal(locked.status, 409);
      assert.equal(locked.payload.unresolved_gated_count, 1);
      assert.match(locked.payload.message, /1 gated item requires founder judgment/i);
    }
  });

  it("unlocks CSV and Markdown export with HTTP 200 once gated items have founder decisions", () => {
    const resolvedItems: AuditItemRow[] = [
      baseItems[0],
      {
        ...baseItems[1],
        human_status: "ROADMAP",
        final_answer:
          "Customer data is encrypted with AES-256 via AWS KMS; automated annual KMS rotation is scheduled for Q3 2026.",
        human_rationale:
          "Confirmed KMS automatic annual rotation ticket scheduled for Q3 2026 sprint.",
        target_quarter: "Q3 2026",
        reviewed_at: "2026-11-26T12:00:00.000Z",
      },
    ];

    const csvUnlocked = buildGatedExportResult({
      workspace,
      run,
      items: resolvedItems,
      decisions: [],
      format: "csv",
    });

    assert.equal(csvUnlocked.ok, true);
    if (csvUnlocked.ok) {
      assert.equal(csvUnlocked.status, 200);
      assert.match(
        csvUnlocked.body,
        /control_id,domain,question,final_answer,evidence_status,citations,human_reviewed,human_decision_type,reviewed_at/
      );
      assert.match(csvUnlocked.body, /ROADMAP/);
    }

    const mdUnlocked = buildGatedExportResult({
      workspace,
      run,
      items: resolvedItems,
      decisions: [],
      format: "markdown",
    });
    assert.equal(mdUnlocked.ok, true);
    if (mdUnlocked.ok) {
      assert.match(mdUnlocked.body, /ProofGate Verified Security Compliance Dossier/);
    }
  });
});

describe("Stage 2: Hybrid RRF Retrieval & Deterministic 0-Token Short-Circuit", () => {
  it("retrieves conflicting docs for BCR-03 and short-circuits unmentioned ISO 27001 (GRC-01) at 0 tokens", async () => {
    const { existsSync, unlinkSync } = await import("node:fs");
    const path = await import("node:path");
    const { computeContentHash } = await import("../lib/chunker.ts");
    const { createWorkspace, upsertKnowledgeDocAndChunks } = await import(
      "../lib/repository.ts"
    );
    const { retrieveEvidenceForQuestion } = await import(
      "../lib/retrieval.ts"
    );

    const dbFile = path.join(process.cwd(), ".proofgate-local-db.json");
    const hadExistingDb = existsSync(dbFile);

    try {
      const ws = await createWorkspace({
        name: "Test Kestrel Workspace",
        company_profile: "Synthetic test",
        is_demo: true,
      });

      for (const seedDoc of KESTREL_SEED_DOCS) {
        const { chunks } = chunkMarkdownDocument(
          seedDoc.raw_markdown,
          seedDoc.title
        );
        await upsertKnowledgeDocAndChunks({
          workspace_id: ws.id,
          title: seedDoc.title,
          category: seedDoc.category,
          raw_markdown: seedDoc.raw_markdown,
          content_hash: computeContentHash(seedDoc.raw_markdown),
          chunks: chunks.map((ch) => ({
            doc_title: seedDoc.title,
            section_heading: ch.section_heading,
            content: ch.content,
            token_estimate: ch.token_estimate,
            embedding: null,
          })),
        });
      }

      // 1. Conflicting backup retention question MUST retrieve both 90-day (doc 01) and 30-day (doc 04)
      const conflictRetrieval = await retrieveEvidenceForQuestion({
        workspaceId: ws.id,
        questionText:
          "What is the exact retention period (in calendar days) for encrypted database backups before permanent automated purge?",
        topK: 3,
      });
      assert.equal(conflictRetrieval.short_circuited, false);
      const docTitles = conflictRetrieval.chunks.map((c) => c.doc_title);
      assert.ok(docTitles.includes("01-security-architecture.md"));
      assert.ok(docTitles.includes("04-data-privacy-and-subprocessors.md"));

      // 2. Unmentioned ISO 27001 / SOC 2 Type II MUST trigger Stage 2 Deterministic Short-Circuit (0 tokens)
      const shortCircuitRetrieval = await retrieveEvidenceForQuestion({
        workspaceId: ws.id,
        questionText:
          "Does your organization hold a current ISO/IEC 27001:2022 certification or an independent SOC 2 Type II attestation report available under NDA?",
        topK: 3,
      });
      assert.equal(shortCircuitRetrieval.short_circuited, true);
      assert.equal(shortCircuitRetrieval.retrieval_mode, "short_circuit");
    } finally {
      if (!hadExistingDb && existsSync(dbFile)) {
        unlinkSync(dbFile);
      }
    }
  });
});
