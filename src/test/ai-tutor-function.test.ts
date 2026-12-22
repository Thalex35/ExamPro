import { describe, expect, it, vi } from "vitest";
import {
  aiTutorEntitlement,
  createAiTutorHandler,
} from "../../supabase/functions/ai-tutor/handler";

const allowedOrigin = "https://exampro-ht.vercel.app";
const userId = "123e4567-e89b-12d3-a456-426614174000";

function createRequest(body: unknown, token = "valid-token") {
  return new Request("https://supabase.example/functions/v1/ai-tutor", {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

function restResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMockFetcher(options?: {
  student?: boolean;
  profile?: Record<string, unknown>;
  conversations?: unknown[];
  messages?: unknown[];
}) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/auth/v1/user")) {
      return restResponse({ id: userId });
    }
    if (url.includes("/rest/v1/rpc/reserve_ai_tutor_request")) {
      return restResponse(1);
    }
    if (url.includes("/rest/v1/rpc/record_ai_tutor_usage")) {
      return restResponse(null);
    }
    if (url.includes("/rest/v1/rpc/release_ai_tutor_request")) {
      return restResponse(true);
    }
    if (url.includes("/rest/v1/user_roles")) {
      return restResponse(
        options?.student === false ? [{ role: "teacher" }] : [{ role: "student" }],
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      return restResponse([
        options?.profile ?? {
          id: userId,
          full_name: "Test Student",
          first_name: "Test",
          last_name: "Student",
          language: "fr",
          level_id: "223e4567-e89b-12d3-a456-426614174000",
          track_id: null,
          onboarded: true,
          is_active: true,
        },
      ]);
    }
    if (url.includes("/rest/v1/ai_conversations")) {
      if (init?.method === "POST") {
        return restResponse([
          {
            id: "323e4567-e89b-12d3-a456-426614174000",
            user_id: userId,
            title: "Nouvelle conversation",
            language: "fr",
          },
        ]);
      }
      if (init?.method === "PATCH") {
        return restResponse([
          { id: "323e4567-e89b-12d3-a456-426614174000", user_id: userId, title: "Renamed" },
        ]);
      }
      if (init?.method === "DELETE") {
        return restResponse(null, 204);
      }
      if (url.includes("select=id,user_id")) {
        return restResponse(
          options?.conversations ?? [
            {
              id: "323e4567-e89b-12d3-a456-426614174000",
              user_id: userId,
              title: "Conversation",
              language: "fr",
            },
          ],
        );
      }
      return restResponse(options?.conversations ?? []);
    }
    if (url.includes("/rest/v1/ai_messages")) {
      if (init?.method === "POST") return restResponse([{}]);
      return restResponse(options?.messages ?? []);
    }
    if (url.includes("/rest/v1/ai_usage_daily")) {
      if (init?.method === "POST") return restResponse([{}]);
      if (init?.method === "PATCH") return restResponse([{}]);
      return restResponse([]);
    }
    if (url.includes("/rest/v1/")) return restResponse([]);
    return restResponse({});
  });
}

describe("AI Tutor entitlement and Edge Function", () => {
  it("uses the documented Groq environment variables and endpoint", async () => {
    const { createGroqProvider } = await import("../../supabase/functions/ai-tutor/provider");
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://api.groq.com/openai/v1/models") {
        return restResponse({ data: [{ id: "openai/gpt-oss-20b" }] });
      }
      expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
      return restResponse({
        model: "openai/gpt-oss-20b",
        choices: [{ message: { content: "Bonjour" } }],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      });
    });

    const provider = createGroqProvider({
      apiKey: "test-groq-key",
      fetcher,
      model: undefined,
    });
    const result = await provider.createChatCompletion([
      { role: "system", content: "Tutor" },
      { role: "user", content: "Bonjour" },
    ]);

    expect(result.content).toBe("Bonjour");
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.groq.com/openai/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-groq-key",
        }),
      }),
    );
  });

  it("grants all eligible students and denies ineligible profiles", () => {
    const baseProfile = {
      id: userId,
      full_name: "Test",
      first_name: "Test",
      last_name: "Student",
      language: "fr",
      level_id: null,
      track_id: null,
      onboarded: true,
      is_active: true,
    };
    expect(aiTutorEntitlement(baseProfile, [{ role: "student" }]).granted).toBe(true);
    expect(
      aiTutorEntitlement({ ...baseProfile, is_active: false }, [{ role: "student" }]).granted,
    ).toBe(false);
    expect(
      aiTutorEntitlement({ ...baseProfile, onboarded: false }, [{ role: "student" }]).granted,
    ).toBe(false);
  });

  it("requires a valid JWT", async () => {
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher: vi.fn(async () => restResponse({}, 401)),
    });
    const response = await handler(createRequest({ action: "list" }, ""));
    expect(response.status).toBe(401);
  });

  it("rejects non-students and incomplete profiles", async () => {
    const cases = [
      {
        student: false,
        profile: {
          id: userId,
          full_name: "Test",
          first_name: "Test",
          last_name: "Student",
          language: "fr",
          level_id: null,
          track_id: null,
          onboarded: true,
          is_active: true,
        },
      },
      {
        student: true,
        profile: {
          id: userId,
          full_name: "Test",
          first_name: "Test",
          last_name: "Student",
          language: "fr",
          level_id: null,
          track_id: null,
          onboarded: false,
          is_active: true,
        },
      },
    ];
    for (const testCase of cases) {
      const fetcher = createMockFetcher({
        student: testCase.student,
        profile: testCase.profile,
      });
      const handler = createAiTutorHandler({
        env: {
          get: (name) =>
            name === "SUPABASE_URL"
              ? "https://supabase.example"
              : name === "SUPABASE_SERVICE_ROLE_KEY"
                ? "service-key"
                : name === "SUPABASE_PUBLISHABLE_KEY"
                  ? "publishable-key"
                  : undefined,
        },
        fetcher,
      });
      const response = await handler(createRequest({ action: "list" }));
      expect(response.status).toBe(403);
    }
  });

  it("lists conversations for an eligible student", async () => {
    const fetcher = createMockFetcher();
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher,
    });
    const response = await handler(createRequest({ action: "list" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty("conversations");
  });

  it("rejects invalid conversation IDs and oversized messages", async () => {
    const fetcher = createMockFetcher();
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher,
    });
    expect(
      (await handler(createRequest({ action: "send", conversationId: "bad", message: "Bonjour" })))
        .status,
    ).toBe(400);
    expect(
      (
        await handler(
          createRequest({
            action: "send",
            conversationId: "323e4567-e89b-12d3-a456-426614174000",
            message: "m".repeat(4001),
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("handles provider failures without exposing secrets", async () => {
    const fetcher = createMockFetcher();
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : name === "GROQ_API_KEY"
                  ? undefined
                  : undefined,
      },
      fetcher,
      provider: {
        createChatCompletion: vi.fn(async () => {
          throw { status: 503, code: "MISSING_API_KEY" };
        }),
      },
    });
    const response = await handler(
      createRequest({
        action: "send",
        conversationId: "323e4567-e89b-12d3-a456-426614174000",
        message: "Bonjour",
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("service-key");
  });

  it("releases an atomic reservation when Groq rejects or times out", async () => {
    const fetcher = createMockFetcher();
    const released: string[] = [];
    const calls: string[] = [];
    const trackingFetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url.includes("/rpc/release_ai_tutor_request")) {
        released.push(url);
        return restResponse(true);
      }
      return fetcher(input, init);
    });
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher: trackingFetcher,
      provider: {
        createChatCompletion: vi.fn(async () => {
          throw { status: 429, code: "RATE_LIMITED", retryAfter: 5 };
        }),
      },
    });

    const response = await handler(
      createRequest({
        action: "send",
        conversationId: "323e4567-e89b-12d3-a456-426614174000",
        message: "Bonjour",
      }),
    );
    expect(response.status).toBe(429);
    expect(released).toHaveLength(1);
    expect(calls.some((call) => call.includes("/rpc/reserve_ai_tutor_request"))).toBe(true);
  });

  it("denies a conversation owned by another student", async () => {
    const fetcher = createMockFetcher({
      conversations: [
        {
          id: "323e4567-e89b-12d3-a456-426614174000",
          user_id: "423e4567-e89b-12d3-a456-426614174000",
          title: "Other student",
          language: "fr",
        },
      ],
    });
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher,
    });
    const response = await handler(
      createRequest({
        action: "get",
        conversationId: "323e4567-e89b-12d3-a456-426614174000",
      }),
    );
    expect(response.status).toBe(404);
  });

  it("does not claim success when a required message persistence write fails", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/auth/v1/user")) return restResponse({ id: userId });
      if (url.includes("/rest/v1/user_roles")) return restResponse([{ role: "student" }]);
      if (url.includes("/rest/v1/profiles")) {
        return restResponse([
          {
            id: userId,
            full_name: "Test Student",
            first_name: "Test",
            last_name: "Student",
            language: "fr",
            level_id: null,
            track_id: null,
            onboarded: true,
            is_active: true,
          },
        ]);
      }
      if (url.includes("/rest/v1/ai_usage_daily")) return restResponse([]);
      if (url.includes("/rest/v1/rpc/reserve_ai_tutor_request")) return restResponse(1);
      if (url.includes("/rest/v1/rpc/release_ai_tutor_request")) return restResponse(true);
      if (url.includes("/rest/v1/rpc/record_ai_tutor_usage")) return restResponse(null);
      if (url.includes("/rest/v1/ai_conversations")) {
        return restResponse([
          {
            id: "323e4567-e89b-12d3-a456-426614174000",
            user_id: userId,
            title: "Conversation",
            language: "fr",
          },
        ]);
      }
      if (url.includes("/rest/v1/ai_messages") && init?.method === "POST") {
        return restResponse({ message: "write failed" }, 500);
      }
      if (url.includes("/rest/v1/")) return restResponse([]);
      return restResponse({});
    });
    const handler = createAiTutorHandler({
      env: {
        get: (name) =>
          name === "SUPABASE_URL"
            ? "https://supabase.example"
            : name === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : name === "SUPABASE_PUBLISHABLE_KEY"
                ? "publishable-key"
                : undefined,
      },
      fetcher,
      provider: {
        createChatCompletion: vi.fn(async () => ({
          content: "Bonjour",
          model: "openai/gpt-oss-20b",
          inputTokens: 10,
          outputTokens: 4,
        })),
      },
    });
    const response = await handler(
      createRequest({
        action: "send",
        conversationId: "323e4567-e89b-12d3-a456-426614174000",
        message: "Bonjour",
      }),
    );
    expect(
      calls.some((call) => call.includes("POST https://supabase.example/rest/v1/ai_messages")),
    ).toBe(true);
    expect(await response.clone().json()).not.toHaveProperty("conversationId");
    expect(response.status).toBe(500);
  });
});
