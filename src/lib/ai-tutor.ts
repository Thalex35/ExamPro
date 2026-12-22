import { supabase } from "@/integrations/supabase/client";

export type AiConversation = {
  id: string;
  title: string;
  language: "fr" | "ht" | "en";
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string | null;
  created_at: string;
  updated_at: string;
};

export type AiMessage = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
};

type AiTutorRequest =
  | { action: "list" }
  | { action: "create"; language?: "fr" | "ht" | "en" }
  | { action: "get"; conversationId: string }
  | {
      action: "send";
      conversationId: string;
      message: string;
      subjectId?: string;
      chapterId?: string;
      topicId?: string;
      responseLanguage?: "fr" | "ht" | "en";
    }
  | { action: "rename"; conversationId: string; title: string }
  | { action: "delete"; conversationId: string };

export async function invokeAiTutor(request: AiTutorRequest) {
  const { data, error } = await supabase.functions.invoke("ai-tutor", {
    body: request,
  });
  if (error) {
    let status = 500;
    let message = "AI Tutor request failed.";
    let code = "AI_REQUEST_FAILED";
    try {
      const context = (error as { context?: Response }).context;
      if (context) {
        status = context.status;
        const payload = (await context.clone().json()) as {
          error?: unknown;
          code?: unknown;
        };
        if (typeof payload.error === "string") message = payload.error;
        if (typeof payload.code === "string") code = payload.code;
      }
    } catch {
      // Keep a safe generic message for malformed provider responses.
    }

    const aiError = new Error(message) as Error & { status: number; code: string };
    aiError.status = status;
    aiError.code =
      code !== "AI_REQUEST_FAILED"
        ? code
        : status === 429
          ? "RATE_LIMITED"
          : status === 401
            ? "UNAUTHORIZED"
            : status === 403
              ? "FORBIDDEN"
              : "AI_REQUEST_FAILED";
    throw aiError;
  }
  return data as
    | { conversations: AiConversation[] }
    | { conversation: AiConversation }
    | { conversation: AiConversation; messages: AiMessage[] }
    | { conversationId: string; message: AiMessage }
    | { success: true };
}
