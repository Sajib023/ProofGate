// Supabase Edge Function: embed-chunk
// Built-in open-weight embeddings via Supabase.ai.Session('gte-small') (384 dims, $0.00, zero API keys)
// Deploy with: supabase functions deploy embed-chunk --no-verify-jwt

declare const Deno: {
  serve: (handler: (req: Request) => Response | Promise<Response>) => void;
};

declare const Supabase: {
  ai: {
    Session: new (model: string) => {
      run: (
        input: string,
        options?: { mean_pool?: boolean; normalize?: boolean }
      ) => Promise<number[] | Float32Array>;
    };
  };
};

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const session = new Supabase.ai.Session("gte-small");

function capWords(text: string, maxWords = 350): string {
  const words = text.trim().split(/\s+/);
  if (words.length <= maxWords) return text.trim();
  return words.slice(0, maxWords).join(" ");
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed. Expected POST." }),
      {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  try {
    const body = (await req.json()) as {
      input?: string;
      inputs?: string[];
    };

    if (Array.isArray(body.inputs)) {
      if (body.inputs.length === 0) {
        return new Response(
          JSON.stringify({
            embeddings: [],
            model: "gte-small",
            dimensions: 384,
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }

      const embeddings: number[][] = [];
      for (const raw of body.inputs) {
        const sanitized = capWords(String(raw ?? ""), 350);
        const output = await session.run(sanitized, {
          mean_pool: true,
          normalize: true,
        });
        embeddings.push(Array.from(output));
      }

      return new Response(
        JSON.stringify({
          embeddings,
          model: "gte-small",
          dimensions: 384,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    if (typeof body.input === "string" && body.input.trim().length > 0) {
      const sanitized = capWords(body.input, 350);
      const output = await session.run(sanitized, {
        mean_pool: true,
        normalize: true,
      });

      return new Response(
        JSON.stringify({
          embedding: Array.from(output),
          model: "gte-small",
          dimensions: 384,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        error: "Request body must provide `input` (string) or `inputs` (string[]).",
      }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown embedding error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
