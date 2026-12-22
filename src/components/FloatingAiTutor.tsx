import { useEffect, useState } from "react";
import { Bot, X } from "lucide-react";
import { useLocation } from "@tanstack/react-router";
import { AiTutorWorkspace } from "@/components/AiTutorWorkspace";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function FloatingAiTutor() {
  const { t } = useI18n();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const isDedicatedPage = location.pathname === "/ai-tutor";

  useEffect(() => {
    if (isDedicatedPage) setOpen(false);
  }, [isDedicatedPage]);

  if (isDedicatedPage) return null;

  return (
    <>
      {open && (
        <div
          className="fixed bottom-[5.5rem] right-3 z-50 w-[calc(100vw-1.5rem)] max-w-[26rem] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:bottom-20 sm:right-6"
          role="dialog"
          aria-label={t("ai.title")}
        >
          <div className="absolute right-11 top-2 z-10">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t("ai.close")}
              className="rounded-md p-2 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <AiTutorWorkspace compact onOpenFull={() => setOpen(false)} />
        </div>
      )}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t("ai.title")}
          aria-expanded={false}
          title={t("ai.title")}
          className={cn(
            "fixed bottom-4 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-background transition-transform hover:scale-105 sm:bottom-6 sm:right-6",
          )}
        >
          <Bot className="h-6 w-6" />
        </button>
      )}
    </>
  );
}
