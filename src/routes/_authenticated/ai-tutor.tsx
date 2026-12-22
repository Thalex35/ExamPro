import { createFileRoute } from "@tanstack/react-router";
import { AiTutorWorkspace } from "@/components/AiTutorWorkspace";
import { PageHeader } from "@/components/States";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/ai-tutor")({
  head: () => ({ meta: [{ title: "Tuteur IA — EXAMPRO" }] }),
  component: AiTutorPage,
});

function AiTutorPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-5">
      <PageHeader title={t("ai.title")} subtitle={t("ai.subtitle")} />
      <AiTutorWorkspace />
    </div>
  );
}
