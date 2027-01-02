import { useTranslation } from "react-i18next";
import { useProjectDirectory, useSetDefaultProject } from "@/api/projects";
import { Select } from '@/components/ui/Select';

/** Multi Project switcher: hidden while disabled or configured hidden; only member projects are listed. */
export function ProjectSwitcher() {
  const { t, i18n } = useTranslation();
  const q = useProjectDirectory();
  const setDefault = useSetDefaultProject();
  const d = q.data;
  if (!d || !d.settings.enabled || !d.settings.switcher_visible || d.projects.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t("projects.switcher")}</span>
      <Select
        className="input"
        data-testid="project-switcher"
        value={d.current_project_code}
        disabled={setDefault.isPending}
        onChange={(e) => setDefault.mutate(e.target.value)}
      >
        {d.projects.map((p) => (
          <option key={p.id} value={p.code}>
            {(i18n.language === "ar" && p.name_ar) || p.name_en}
          </option>
        ))}
      </Select>
    </label>
  );
}
