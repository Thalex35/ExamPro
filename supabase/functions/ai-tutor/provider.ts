export type TutorProviderMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type TutorProviderResult = {
  content: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
};

export type TutorProviderError = {
  status: number;
  code: "MISSING_API_KEY" | "RATE_LIMITED" | "TIMEOUT" | "PROVIDER_ERROR";
  retryAfter?: number | undefined;
};

export interface AiTutorProvider {
  createChatCompletion(messages: TutorProviderMessage[]): Promise<TutorProviderResult>;
}

type ProviderOptions = {
  apiKey: string | undefined;
  fetcher?: typeof fetch;
  model: string | undefined;
  timeoutMs?: number;
};

const approvedModels = new Set([
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
]);

let resolvedModelPromise: Promise<string> | null = null;

export function createGroqProvider({
  apiKey,
  fetcher = fetch,
  model,
  timeoutMs = 45000,
}: ProviderOptions): AiTutorProvider {
  return {
    async createChatCompletion(messages) {
      if (!apiKey) {
        throw { status: 503, code: "MISSING_API_KEY" } satisfies TutorProviderError;
      }

      const configuredModel = model?.trim() || "openai/gpt-oss-20b";
      const allowedModel = approvedModels.has(configuredModel)
        ? configuredModel
        : "openai/gpt-oss-20b";

      if (!resolvedModelPromise) {
        resolvedModelPromise = resolveGroqModel(fetcher, apiKey, allowedModel);
      }
      const selectedModel = await resolvedModelPromise;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      let response: Response;
      try {
        response = await fetcher("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: selectedModel,
            messages,
            temperature: 0.6,
            max_completion_tokens: 1200,
            stream: false,
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw { status: 504, code: "TIMEOUT" } satisfies TutorProviderError;
        }
        throw { status: 502, code: "PROVIDER_ERROR" } satisfies TutorProviderError;
      } finally {
        clearTimeout(timeout);
      }

      if (response.status === 429) {
        const retryAfterHeader = response.headers.get("retry-after");
        const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
        throw {
          status: 429,
          code: "RATE_LIMITED",
          ...(Number.isFinite(retryAfter) ? { retryAfter } : {}),
        } satisfies TutorProviderError;
      }

      if (!response.ok) {
        throw { status: 502, code: "PROVIDER_ERROR" } satisfies TutorProviderError;
      }

      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw { status: 502, code: "PROVIDER_ERROR" } satisfies TutorProviderError;
      }

      if (!result || typeof result !== "object") {
        throw { status: 502, code: "PROVIDER_ERROR" } satisfies TutorProviderError;
      }

      const payload = result as {
        model?: unknown;
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      };
      const content =
        typeof payload.choices?.[0]?.message?.content === "string"
          ? payload.choices[0].message.content.trim()
          : "";
      if (!content) {
        throw { status: 502, code: "PROVIDER_ERROR" } satisfies TutorProviderError;
      }

      const inputTokens =
        typeof payload.usage?.prompt_tokens === "number" ? payload.usage.prompt_tokens : undefined;
      const outputTokens =
        typeof payload.usage?.completion_tokens === "number"
          ? payload.usage.completion_tokens
          : undefined;

      return {
        content,
        model: typeof payload.model === "string" ? payload.model : selectedModel,
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
      };
    },
  };
}

async function resolveGroqModel(fetcher: typeof fetch, apiKey: string, preferredModel: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        data?: Array<{ id?: unknown }>;
      };
      const ids = new Set(
        (payload.data ?? [])
          .map((model) => (typeof model.id === "string" ? model.id : ""))
          .filter(Boolean),
      );
      if (ids.has(preferredModel)) return preferredModel;
      for (const candidate of ["openai/gpt-oss-20b", "llama-3.1-8b-instant"]) {
        if (ids.has(candidate)) return candidate;
      }
    }
  } catch {
    // The chat request below remains the source of truth for provider availability.
  } finally {
    clearTimeout(timeout);
  }
  return preferredModel;
}
