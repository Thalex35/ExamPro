import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiTutorWorkspace } from "@/components/AiTutorWorkspace";
import { FloatingAiTutor } from "@/components/FloatingAiTutor";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  t: (key: string) => key,
  name: (item: { name_fr: string }) => item.name_fr,
  pathname: "/dashboard",
}));

vi.mock("@/lib/ai-tutor", () => ({
  invokeAiTutor: mocks.invoke,
}));

vi.mock("@/lib/session", () => ({
  useMe: () => ({
    data: {
      profile: {
        level_id: "level-1",
        track_id: "track-1",
      },
    },
  }),
}));

vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  return {
    useLocation: () => ({ pathname: mocks.pathname }),
    Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) =>
      React.createElement("a", { href: to, ...props }, children),
  };
});

vi.mock("@/lib/catalog", () => ({
  catalogQuery: {
    queryKey: ["catalog"],
    queryFn: async () => ({
      levels: [],
      tracks: [],
      subjects: [{ id: "subject-1", name_fr: "Mathématiques", name_ht: "Matematik" }],
      levelSubjects: [{ level_id: "level-1", subject_id: "subject-1" }],
      trackSubjects: [{ track_id: "track-1", subject_id: "subject-1" }],
      chapters: [
        {
          id: "chapter-1",
          subject_id: "subject-1",
          level_id: "level-1",
          name_fr: "Algèbre",
          name_ht: "Aljèb",
        },
      ],
      topics: [{ id: "topic-1", chapter_id: "chapter-1", name_fr: "Suites", name_ht: "Siksesyon" }],
    }),
  },
  subjectsFor: () => [{ id: "subject-1", name_fr: "Mathématiques", name_ht: "Matematik" }],
  chaptersFor: () => [
    {
      id: "chapter-1",
      subject_id: "subject-1",
      level_id: "level-1",
      name_fr: "Algèbre",
      name_ht: "Aljèb",
    },
  ],
  topicsFor: () => [
    { id: "topic-1", chapter_id: "chapter-1", name_fr: "Suites", name_ht: "Siksesyon" },
  ],
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: mocks.t,
    name: mocks.name,
    lang: "fr",
  }),
}));

function renderWorkspace(compact = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      {compact ? <FloatingAiTutor /> : <AiTutorWorkspace />}
    </QueryClientProvider>,
  );
}

describe("AI Tutor workspace integration", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.pathname = "/dashboard";
    mocks.invoke.mockImplementation(async (request: { action: string }) => {
      if (request.action === "list") {
        return {
          conversations: [
            {
              id: "conversation-1",
              title: "Algèbre",
              language: "fr",
              subject_id: "subject-1",
              chapter_id: "chapter-1",
              topic_id: "topic-1",
              created_at: "",
              updated_at: "",
            },
          ],
        };
      }
      if (request.action === "get") {
        return {
          conversation: {
            id: "conversation-1",
            title: "Algèbre",
            language: "fr",
            subject_id: "subject-1",
            chapter_id: "chapter-1",
            topic_id: "topic-1",
            created_at: "",
            updated_at: "",
          },
          messages: [
            { role: "user", content: "Explique les suites" },
            { role: "assistant", content: "Une suite est..." },
          ],
        };
      }
      if (request.action === "send") {
        return {
          conversationId: "conversation-1",
          message: { role: "assistant", content: "Réponse" },
        };
      }
      return { conversation: { id: "conversation-1" } };
    });
  });

  it("restores and sends academic context", async () => {
    renderWorkspace();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Mathématiques")).toBeInTheDocument();
    });
    expect(screen.getByDisplayValue("Algèbre")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Suites")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "ai.inputPlaceholder" }), {
      target: { value: "Aide-moi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ai.send" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "send",
          subjectId: "subject-1",
          chapterId: "chapter-1",
          topicId: "topic-1",
        }),
      );
    });
  });

  it("opens the floating assistant with the shared workspace", async () => {
    renderWorkspace(true);
    fireEvent.click(screen.getByRole("button", { name: "ai.title" }));
    expect(await screen.findByRole("dialog", { name: "ai.title" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "ai.inputPlaceholder" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ai.openFull" })).toHaveAttribute("href", "/ai-tutor");
  });

  it("hides the floating launcher on the dedicated AI Tutor route", () => {
    mocks.pathname = "/ai-tutor";
    renderWorkspace(true);
    expect(screen.queryByRole("button", { name: "ai.title" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "ai.title" })).not.toBeInTheDocument();
  });

  it("shows daily-limit errors in localized text", async () => {
    mocks.invoke.mockImplementation(async (request: { action: string }) => {
      if (request.action === "list") return { conversations: [] };
      if (request.action === "create") {
        return {
          conversation: {
            id: "conversation-1",
            title: "Nouvelle conversation",
            language: "fr",
            subject_id: null,
            chapter_id: null,
            topic_id: null,
            created_at: "",
            updated_at: "",
          },
        };
      }
      if (request.action === "send") {
        throw Object.assign(new Error("ai.dailyLimit"), {
          status: 429,
          code: "RATE_LIMITED",
        });
      }
      throw Object.assign(new Error("Daily AI Tutor limit reached."), {
        status: 429,
        code: "RATE_LIMITED",
      });
    });
    renderWorkspace();

    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "ai.inputPlaceholder" })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByRole("textbox", { name: "ai.inputPlaceholder" }), {
      target: { value: "Aide-moi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ai.send" }));
    expect(await screen.findByText("ai.dailyLimit")).toBeInTheDocument();
  });
});
