import { createHash } from "node:crypto";
import Papa from "papaparse";

export interface ParsedChunk {
  doc_title: string;
  section_heading: string;
  content: string;
  word_count: number;
  token_estimate: number;
}

export interface ParsedQuestionnaireRow {
  control_id: string;
  domain: string;
  question_text: string;
}

const TARGET_MAX_WORDS = 260;
const HARD_MAX_WORDS = 340; // Strictly under 350 words / 512 tokens for Supabase gte-small
const OVERLAP_WORDS = 36;

export function computeContentHash(raw: string): string {
  return createHash("sha256").update(raw.trim(), "utf8").digest("hex");
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function estimateTokens(text: string): number {
  const words = countWords(text);
  return Math.max(1, Math.ceil(words * 1.33));
}

function splitLongParagraphIntoWindows(paragraph: string): string[] {
  const sentences = paragraph
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) {
    const words = paragraph.trim().split(/\s+/);
    const windows: string[] = [];
    let start = 0;
    while (start < words.length) {
      const slice = words.slice(start, start + HARD_MAX_WORDS);
      windows.push(slice.join(" "));
      if (start + HARD_MAX_WORDS >= words.length) break;
      start += HARD_MAX_WORDS - OVERLAP_WORDS;
    }
    return windows;
  }

  const chunks: string[] = [];
  let currentSentences: string[] = [];
  let currentWords = 0;

  for (const sentence of sentences) {
    const sWords = countWords(sentence);
    if (sWords > HARD_MAX_WORDS) {
      if (currentSentences.length > 0) {
        chunks.push(currentSentences.join(" "));
        currentSentences = [];
        currentWords = 0;
      }
      const subWindows = splitLongParagraphIntoWindows(sentence);
      chunks.push(...subWindows);
      continue;
    }

    if (currentWords + sWords > HARD_MAX_WORDS && currentSentences.length > 0) {
      chunks.push(currentSentences.join(" "));
      // Carry trailing sentences up to OVERLAP_WORDS for semantic continuity
      const overlap: string[] = [];
      let overlapCount = 0;
      for (let i = currentSentences.length - 1; i >= 0; i--) {
        const w = countWords(currentSentences[i]);
        if (overlapCount + w > OVERLAP_WORDS && overlap.length > 0) break;
        overlap.unshift(currentSentences[i]);
        overlapCount += w;
      }
      currentSentences = [...overlap, sentence];
      currentWords = overlapCount + sWords;
    } else {
      currentSentences.push(sentence);
      currentWords += sWords;
    }
  }

  if (currentSentences.length > 0) {
    chunks.push(currentSentences.join(" "));
  }

  return chunks;
}

function extractTrailingOverlap(text: string): string {
  const sentences = text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) return "";

  const chosen: string[] = [];
  let words = 0;
  for (let i = sentences.length - 1; i >= 0; i--) {
    const w = countWords(sentences[i]);
    if (words + w > OVERLAP_WORDS && chosen.length > 0) break;
    if (w <= OVERLAP_WORDS * 2) {
      chosen.unshift(sentences[i]);
      words += w;
    }
    if (words >= OVERLAP_WORDS) break;
  }

  return chosen.join(" ");
}

/**
 * Stage 1 — Deterministic Heading-Aware Markdown Chunker (0 LLM Tokens)
 * Splits Markdown/TXT documents along #, ##, ### boundaries into overlapping
 * semantic chunks (target ~180–280 words, capped at 340 words / <512 tokens)
 * preserving doc_title and hierarchical section_heading.
 */
export function chunkMarkdownDocument(
  rawMarkdown: string,
  fallbackTitle: string
): { docTitle: string; chunks: ParsedChunk[] } {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n").trim();
  const lines = normalized.split("\n");

  let docTitle = fallbackTitle.replace(/\.(md|txt|markdown)$/i, "").trim();
  let h1 = "";
  let h2 = "";
  let h3 = "";

  interface RawSection {
    heading: string;
    bodyLines: string[];
  }

  const sections: RawSection[] = [];
  let currentHeading = "Overview";
  let currentBody: string[] = [];

  const flushSection = () => {
    const text = currentBody.join("\n").trim();
    if (text.length > 0) {
      sections.push({
        heading: currentHeading,
        bodyLines: [...currentBody],
      });
    }
    currentBody = [];
  };

  for (const line of lines) {
    const h1Match = /^#\s+(.+)$/.exec(line);
    const h2Match = /^##\s+(.+)$/.exec(line);
    const h3Match = /^###\s+(.+)$/.exec(line);

    if (h1Match) {
      flushSection();
      h1 = h1Match[1].trim();
      if (
        !docTitle ||
        docTitle === fallbackTitle.replace(/\.(md|txt|markdown)$/i, "").trim()
      ) {
        docTitle = h1;
      }
      h2 = "";
      h3 = "";
      currentHeading = h1;
    } else if (h2Match) {
      flushSection();
      h2 = h2Match[1].trim();
      h3 = "";
      currentHeading = h2;
    } else if (h3Match) {
      flushSection();
      h3 = h3Match[1].trim();
      currentHeading = h2 ? `${h2} > ${h3}` : h3;
    } else {
      currentBody.push(line);
    }
  }
  flushSection();

  if (sections.length === 0 && normalized.length > 0) {
    sections.push({
      heading: "General Policy",
      bodyLines: [normalized],
    });
  }

  const outputChunks: ParsedChunk[] = [];

  for (const section of sections) {
    const sectionText = section.bodyLines.join("\n").trim();
    const paragraphs = sectionText
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let buffer: string[] = [];
    let bufferWords = 0;

    const emitBuffer = () => {
      const combined = buffer.join("\n\n").trim();
      if (!combined) return;
      const wc = countWords(combined);
      outputChunks.push({
        doc_title: docTitle,
        section_heading: section.heading,
        content: combined,
        word_count: wc,
        token_estimate: estimateTokens(combined),
      });
    };

    for (const para of paragraphs) {
      const pWords = countWords(para);

      if (pWords > HARD_MAX_WORDS) {
        if (buffer.length > 0) {
          emitBuffer();
          buffer = [];
          bufferWords = 0;
        }
        const windows = splitLongParagraphIntoWindows(para);
        for (const win of windows) {
          const wc = countWords(win);
          outputChunks.push({
            doc_title: docTitle,
            section_heading: section.heading,
            content: win,
            word_count: wc,
            token_estimate: estimateTokens(win),
          });
        }
        continue;
      }

      if (bufferWords + pWords > TARGET_MAX_WORDS && buffer.length > 0) {
        const previousCombined = buffer.join("\n\n").trim();
        emitBuffer();
        const overlapText = extractTrailingOverlap(previousCombined);
        const overlapWc = countWords(overlapText);
        if (overlapText && overlapWc + pWords <= HARD_MAX_WORDS) {
          buffer = [overlapText, para];
          bufferWords = overlapWc + pWords;
        } else {
          buffer = [para];
          bufferWords = pWords;
        }
      } else {
        buffer.push(para);
        bufferWords += pWords;
      }
    }

    if (buffer.length > 0) {
      emitBuffer();
    }
  }

  return { docTitle, chunks: outputChunks };
}

/**
 * Stage 1 — Deterministic CSV Questionnaire Parser (PapaParse)
 * Auto-detects control_id, domain, and question columns across CSA CAIQ, SIG Lite, and custom RFPs.
 */
export function parseQuestionnaireCsv(
  csvText: string
): ParsedQuestionnaireRow[] {
  const cleaned = csvText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new Error("Uploaded CSV file is empty.");
  }

  const parsed = Papa.parse<Record<string, string>>(cleaned, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  if (!parsed.data || parsed.data.length === 0) {
    throw new Error("No questionnaire rows found in CSV.");
  }

  const headers = parsed.meta.fields ?? Object.keys(parsed.data[0] ?? {});

  const findHeader = (candidates: RegExp[]): string | undefined => {
    for (const regex of candidates) {
      const match = headers.find((h) => regex.test(h));
      if (match) return match;
    }
    return undefined;
  };

  const controlCol = findHeader([
    /^control[_\s-]*id$/i,
    /^caiq[_\s-]*id$/i,
    /^question[_\s-]*id$/i,
    /^ref(erence)?[_\s-]*id$/i,
    /^id$/i,
    /^code$/i,
  ]);

  const domainCol = findHeader([
    /^domain$/i,
    /^category$/i,
    /^control[_\s-]*domain$/i,
    /^section$/i,
    /^area$/i,
    /^group$/i,
  ]);

  const questionCol =
    findHeader([
      /^question([_\s-]*text)?$/i,
      /^consensus[_\s-]*assessment[_\s-]*question$/i,
      /^requirement$/i,
      /^prompt$/i,
      /^inquiry$/i,
      /^control[_\s-]*question$/i,
      /question/i,
    ]) ?? headers[headers.length - 1];

  const rows: ParsedQuestionnaireRow[] = [];

  parsed.data.forEach((rawRow, idx) => {
    const questionText = String(
      (questionCol ? rawRow[questionCol] : "") ?? ""
    ).trim();

    if (!questionText || questionText.length < 5) {
      return;
    }

    const rawControlId = controlCol ? String(rawRow[controlCol] ?? "").trim() : "";
    const controlId =
      rawControlId || `Q-${String(idx + 1).padStart(2, "0")}`;

    const rawDomain = domainCol ? String(rawRow[domainCol] ?? "").trim() : "";
    const domain = rawDomain || "General Security";

    rows.push({
      control_id: controlId,
      domain,
      question_text: questionText,
    });
  });

  if (rows.length === 0) {
    throw new Error(
      "Could not detect any valid question rows in CSV. Expected columns such as control_id, domain, question."
    );
  }

  return rows;
}
