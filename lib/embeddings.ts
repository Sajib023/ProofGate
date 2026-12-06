const EXPECTED_DIMENSIONS = 384;
const EMBED_TIMEOUT_MS = 8000;

export function isEmbedFunctionConfigured(): boolean {
  const url = process.env.SUPABASE_EMBED_FUNCTION_URL?.trim();
  return Boolean(url && url.startsWith("http"));
}

function getEmbedAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
    headers.apikey = key;
  }
  return headers;
}

function isValidVector(vec: unknown): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length === EXPECTED_DIMENSIONS &&
    vec.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

/**
 * Calls Supabase Edge Function `embed-chunk` (`Supabase.ai.Session('gte-small')`, 384 dims).
 * Automatically falls back to `null` (FTS + Trigram mode) if URL is unset or unreachable.
 */
export async function embedSingleText(text: string): Promise<number[] | null> {
  const url = process.env.SUPABASE_EMBED_FUNCTION_URL?.trim();
  if (!url || !text.trim()) {
    return null;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: getEmbedAuthHeaders(),
      body: JSON.stringify({ input: text.trim() }),
      signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as { embedding?: unknown };
    if (isValidVector(data.embedding)) {
      return data.embedding;
    }
    return null;
  } catch {
    return null;
  }
}

export async function embedTextBatch(
  texts: string[]
): Promise<(number[] | null)[]> {
  const url = process.env.SUPABASE_EMBED_FUNCTION_URL?.trim();
  if (!url || texts.length === 0) {
    return texts.map(() => null);
  }

  try {
    // Batch in groups of 16 chunks to keep Edge Function latency predictable
    const results: (number[] | null)[] = [];
    const batchSize = 16;

    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      const res = await fetch(url, {
        method: "POST",
        headers: getEmbedAuthHeaders(),
        body: JSON.stringify({ inputs: slice }),
        signal: AbortSignal.timeout(EMBED_TIMEOUT_MS * 2),
      });

      if (!res.ok) {
        return texts.map(() => null);
      }

      const data = (await res.json()) as { embeddings?: unknown[] };
      if (!Array.isArray(data.embeddings) || data.embeddings.length !== slice.length) {
        return texts.map(() => null);
      }

      for (const vec of data.embeddings) {
        results.push(isValidVector(vec) ? vec : null);
      }
    }

    return results;
  } catch {
    return texts.map(() => null);
  }
}
