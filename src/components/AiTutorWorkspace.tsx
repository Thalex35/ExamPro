import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Bot, ExternalLink, Loader2, Menu, Plus, Send, Trash2, X } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { invokeAiTutor, type AiConversation, type AiMessage } from "@/lib/ai-tutor";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { catalogQuery, chaptersFor, subjectsFor, topicsFor } from "@/lib/catalog";
import { useMe } from "@/lib/session";
import { MarkdownLesson } from "@/components/MarkdownLesson";

type AiTutorWorkspaceProps = {
  compact?: boolean;
  onOpenFull?: () => void;
};

export function AiTutorWorkspace({ compact = false, onOpenFull }: AiTutorWorkspaceProps) {
  const { t, name, lang } = useI18n();
  const { data: me } = useMe();
  const catalog = useQuery(catalogQuery);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [subjectId, setSubjectId] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const catalogData = catalog.data;
  const subjects = catalogData
    ? subjectsFor(catalogData, me?.profile?.level_id, me?.profile?.track_id)
    : [];
  const chapters = catalogData
    ? chaptersFor(catalogData, subjectId || null, me?.profile?.level_id)
    : [];
  const topics = catalogData ? topicsFor(catalogData, chapterId || null) : [];

  const openConversation = useCallback(
    async (id: string) => {
      setConversationId(id);
      setHistoryOpen(false);
      setError(null);
      try {
        const result = await invokeAiTutor({ action: "get", conversationId: id });
        if (!("messages" in result)) throw new Error(t("ai.errorGeneric"));
        setMessages(result.messages);
        setSubjectId(result.conversation.subject_id ?? "");
        setChapterId(result.conversation.chapter_id ?? "");
        setTopicId(result.conversation.topic_id ?? "");
      } catch {
        setError(t("ai.errorGeneric"));
      }
    },
    [t],
  );

  const loadConversations = useCallback(
    async (preferredId?: string) => {
      setLoading(true);
      setError(null);
      try {
        const result = await invokeAiTutor({ action: "list" });
        if (!("conversations" in result)) throw new Error(t("ai.errorGeneric"));
        setConversations(result.conversations);
        const nextId =
          preferredId && result.conversations.some((item) => item.id === preferredId)
            ? preferredId
            : (result.conversations[0]?.id ?? null);
        if (nextId) await openConversation(nextId);
        else setMessages([]);
      } catch {
        setError(t("ai.errorGeneric"));
      } finally {
        setLoading(false);
      }
    },
    [openConversation, t],
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === "function") {
      bottomRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messages, sending]);

  async function createConversation() {
    setError(null);
    setLoading(true);
    try {
      const result = await invokeAiTutor({ action: "create", language: lang });
      if (!("conversation" in result)) throw new Error(t("ai.errorGeneric"));
      const conversation = result.conversation;
      setConversations((current) => [conversation, ...current]);
      setConversationId(conversation.id);
      setMessages([]);
      setSubjectId("");
      setChapterId("");
      setTopicId("");
    } catch {
      setError(t("ai.errorGeneric"));
    } finally {
      setLoading(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || sending) return;

    setSending(true);
    setError(null);
    let activeConversationId = conversationId;
    try {
      if (!activeConversationId) {
        const created = await invokeAiTutor({ action: "create", language: lang });
        if (!("conversation" in created)) throw new Error(t("ai.errorGeneric"));
        activeConversationId = created.conversation.id;
        setConversationId(activeConversationId);
        setConversations((current) => [created.conversation, ...current]);
      }
      setMessages((current) => [...current, { role: "user", content: message }]);
      setInput("");
      const result = await invokeAiTutor({
        action: "send",
        conversationId: activeConversationId,
        message,
        ...(subjectId ? { subjectId } : {}),
        ...(chapterId ? { chapterId } : {}),
        ...(topicId ? { topicId } : {}),
      });
      if (!("message" in result)) throw new Error(t("ai.errorGeneric"));
      setMessages((current) => [...current, result.message]);
      await loadConversations(activeConversationId);
    } catch (caught) {
      setMessages((current) =>
        current.filter(
          (item, index) =>
            !(item.role === "user" && item.content === message && index === current.length - 1),
        ),
      );
      setInput(message);
      const status =
        caught instanceof Error && "status" in caught
          ? Number((caught as Error & { status: unknown }).status)
          : 500;
      const code =
        caught instanceof Error && "code" in caught
          ? String((caught as Error & { code: unknown }).code)
          : "";
      setError(
        status === 429
          ? code === "AI_PROVIDER_RATE_LIMITED"
            ? t("ai.providerBusy")
            : t("ai.dailyLimit")
          : status === 401
            ? t("ai.authRequired")
            : status === 403
              ? t("ai.accessDenied")
              : status === 502 || code === "AI_PROVIDER_UNAVAILABLE"
                ? t("ai.providerUnavailable")
                : status === 503
                  ? t("ai.providerUnavailable")
                  : status === 504 || code === "AI_PROVIDER_TIMEOUT"
                    ? t("ai.networkError")
                    : status >= 500
                      ? t("ai.persistenceError")
                      : t("ai.errorGeneric"),
      );
    } finally {
      setSending(false);
    }
  }

  async function renameConversation(id: string, currentTitle: string) {
    const nextTitle = window.prompt(t("ai.rename"), currentTitle)?.trim();
    if (!nextTitle) return;
    setRenamingId(id);
    setError(null);
    try {
      const result = await invokeAiTutor({
        action: "rename",
        conversationId: id,
        title: nextTitle,
      });
      if (!("conversation" in result)) throw new Error(t("ai.errorGeneric"));
      setConversations((current) =>
        current.map((item) => (item.id === id ? result.conversation : item)),
      );
    } catch {
      setError(t("ai.errorGeneric"));
    } finally {
      setRenamingId(null);
    }
  }

  async function deleteConversation(id: string) {
    if (!window.confirm(t("ai.confirmDelete"))) return;
    setDeletingId(id);
    setError(null);
    try {
      await invokeAiTutor({ action: "delete", conversationId: id });
      const remaining = conversations.filter((item) => item.id !== id);
      setConversations(remaining);
      if (conversationId === id) {
        setConversationId(remaining[0]?.id ?? null);
        setMessages([]);
        if (remaining[0]) await openConversation(remaining[0].id);
      }
    } catch {
      setError(t("ai.errorGeneric"));
    } finally {
      setDeletingId(null);
    }
  }

  const examples = [t("ai.example1"), t("ai.example2"), t("ai.example3")];

  return (
    <div
      className={cn(
        "relative grid min-h-0 overflow-hidden border-border bg-card",
        compact
          ? "h-[min(32rem,calc(100vh-6rem))] grid-rows-[auto_minmax(0,1fr)_auto]"
          : "h-[calc(100vh-10rem)] min-h-[560px] rounded-2xl border md:grid-cols-[240px_minmax(0,1fr)]",
      )}
    >
      {!compact && (
        <aside
          className={cn(
            "absolute inset-y-0 left-0 z-30 w-[240px] border-r border-border bg-card shadow-xl md:static md:block md:shadow-none",
            historyOpen ? "block" : "hidden md:block",
          )}
        >
          <div className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2 border-b px-3 py-3">
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              aria-label={t("ai.closeHistory")}
              title={t("ai.closeHistory")}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
            <span className="truncate text-sm font-bold text-heading">{t("ai.history")}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void createConversation()}
              disabled={loading}
              className="h-9 max-w-[126px] px-2"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="min-w-0 leading-tight">{t("ai.new")}</span>
            </Button>
          </div>
          <div className="max-h-[calc(100%-61px)] overflow-y-auto p-2">
            {conversations.map((conversation) => (
              <div
                key={conversation.id}
                className={cn(
                  "group mb-1 grid grid-cols-[minmax(0,1fr)_32px_32px] items-center rounded-lg",
                  conversationId === conversation.id && "bg-accent",
                )}
              >
                <button
                  type="button"
                  onClick={() => void openConversation(conversation.id)}
                  className="min-w-0 px-3 py-2.5 text-left"
                >
                  <span
                    className="block truncate text-sm font-semibold text-heading"
                    title={conversation.title}
                  >
                    {conversation.title}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={t("ai.rename")}
                  title={t("ai.rename")}
                  onClick={() => void renameConversation(conversation.id, conversation.title)}
                  disabled={renamingId === conversation.id || deletingId === conversation.id}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-50"
                >
                  {renamingId === conversation.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    "↻"
                  )}
                </button>
                <button
                  type="button"
                  aria-label={t("ai.delete")}
                  title={t("ai.delete")}
                  onClick={() => void deleteConversation(conversation.id)}
                  disabled={deletingId === conversation.id || renamingId === conversation.id}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                >
                  {deletingId === conversation.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </aside>
      )}

      <section className="flex min-h-0 flex-col">
        {compact && (
          <div className="flex items-center border-b border-border px-3 py-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand/10 text-deep">
              <Bot className="h-4 w-4" />
            </span>
            <div className="ml-2 min-w-0 flex-1">
              <p className="text-sm font-bold text-heading">{t("ai.title")}</p>
              <p className="truncate text-[11px] text-muted-foreground">{t("ai.subtitle")}</p>
            </div>
            {onOpenFull && (
              <Link
                to="/ai-tutor"
                onClick={onOpenFull}
                aria-label={t("ai.openFull")}
                className="rounded-md p-2 text-muted-foreground hover:bg-muted"
              >
                <ExternalLink className="h-4 w-4" />
              </Link>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col">
          {!compact && (
            <div className="flex items-center justify-between border-b px-4 py-3 md:hidden">
              <button
                type="button"
                onClick={() => setHistoryOpen((open) => !open)}
                className="rounded-md p-2 hover:bg-muted"
              >
                <Menu className="h-4 w-4" />
              </button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void createConversation()}
              >
                <Plus className="h-4 w-4" />
                {t("ai.new")}
              </Button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
            {loading && !messages.length ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t("common.loading")}
              </div>
            ) : !messages.length ? (
              <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center">
                <div className="mb-5 text-center">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                    <Bot className="h-6 w-6" />
                  </span>
                  <h2 className="mt-3 text-xl font-bold text-heading">{t("ai.empty")}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{t("ai.emptyHint")}</p>
                </div>
                <div className="grid gap-2">
                  {examples.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setInput(example)}
                      className="rounded-xl border border-border bg-card px-4 py-3 text-left text-sm text-heading hover:border-brand/50 hover:bg-muted/40"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-3">
                {messages.map((message, index) => (
                  <div
                    key={message.id ?? `${message.role}-${index}`}
                    className={cn(
                      "flex",
                      message.role === "user" ? "justify-end" : "justify-start",
                    )}
                  >
                    <div
                      className={cn(
                        "max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed",
                        message.role === "user"
                          ? "rounded-br-md bg-primary text-primary-foreground"
                          : "rounded-bl-md border border-border bg-muted/50 text-heading",
                      )}
                    >
                      {message.role === "assistant" ? (
                        <MarkdownLesson content={message.content} />
                      ) : (
                        <span className="whitespace-pre-wrap">{message.content}</span>
                      )}
                    </div>
                  </div>
                ))}
                {sending && (
                  <div className="flex justify-start">
                    <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t("ai.thinking")}
                    </div>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {error && (
            <div className="mx-3 mb-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:mx-5">
              {error}
            </div>
          )}

          <form onSubmit={submit} className="border-t border-border p-3 sm:p-4">
            {catalogData && subjects.length > 0 && (
              <div className={cn("mb-2 grid gap-2", compact ? "grid-cols-1" : "sm:grid-cols-3")}>
                <label className="min-w-0">
                  <span className="sr-only">{t("ai.subject")}</span>
                  <select
                    value={subjectId}
                    onChange={(event) => {
                      setSubjectId(event.target.value);
                      setChapterId("");
                      setTopicId("");
                    }}
                    disabled={sending}
                    className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs text-heading outline-none focus:border-brand"
                  >
                    <option value="">{t("ai.subject")}</option>
                    {subjects.map((subject) => (
                      <option key={subject.id} value={subject.id}>
                        {name(subject)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  <span className="sr-only">{t("ai.chapter")}</span>
                  <select
                    value={chapterId}
                    onChange={(event) => {
                      setChapterId(event.target.value);
                      setTopicId("");
                    }}
                    disabled={!subjectId || sending}
                    className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs text-heading outline-none focus:border-brand disabled:opacity-60"
                  >
                    <option value="">{t("ai.chapter")}</option>
                    {chapters.map((chapter) => (
                      <option key={chapter.id} value={chapter.id}>
                        {name(chapter)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  <span className="sr-only">{t("ai.topic")}</span>
                  <select
                    value={topicId}
                    onChange={(event) => setTopicId(event.target.value)}
                    disabled={!chapterId || sending}
                    className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs text-heading outline-none focus:border-brand disabled:opacity-60"
                  >
                    <option value="">{t("ai.topic")}</option>
                    {topics.map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {name(topic)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="flex items-end gap-2 rounded-xl border border-border bg-background p-2 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                rows={2}
                maxLength={4000}
                aria-label={t("ai.inputPlaceholder")}
                placeholder={t("ai.inputPlaceholder")}
                className="min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none"
              />
              <Button
                type="submit"
                size="icon"
                disabled={!input.trim() || sending}
                aria-label={t("ai.send")}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
