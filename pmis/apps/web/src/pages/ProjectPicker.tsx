import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useProjectDirectory, useSetDefaultProject } from "@/api/projects";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/States";

/** Multi Project post-login picker: the projects available to the caller by membership and permission. */
export function ProjectPicker() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const q = useProjectDirectory();
  const setDefault = useSetDefaultProject();
  const choose = (code: string) => setDefault.mutate(code, { onSuccess: () => nav("/") });
  return (
    <div className="mx-auto max-w-5xl p-3">
      <PageHeader title={t("projects.picker_title")} subtitle={t("projects.picker_subtitle")} testid="project-picker-header" />
      <p className="mb-3">
        <Link className="btn" data-testid="project-create-card" to="/pmo/plc-creation?from=projects-list">
          {t("projects.create_project")}
        </Link>
      </p>
      {q.isLoading ? (
        <LoadingSkeleton testid="project-picker-loading" />
      ) : q.isError || !q.data ? (
        <ErrorState onRetry={() => void q.refetch()} testid="project-picker-error" />
      ) : !q.data.projects.length ? (
        <EmptyState title={t("projects.empty")} hint={t("projects.empty_hint")} testid="project-picker-empty" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="project-picker-grid">
          {q.data.projects.map((p) => (
            <button
              key={p.id}
              type="button"
              className="card p-3 text-start hover:bg-hover"
              data-testid={`project-picker-${p.code}`}
              disabled={setDefault.isPending}
              onClick={() => choose(p.code)}
            >
              <span className="text-base font-semibold">{(i18n.language === "ar" && p.name_ar) || p.name_en}</span>
              <span className="mt-1 block text-xs text-mute">
                {p.code} · {t("projects.sites", { n: p.site_count })}
                {p.is_default ? ` · ${t("projects.default")}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
