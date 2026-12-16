import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setRequestScope, type ApiError } from "./client";

/** Multi Project (contract 0.15.7226): picker directory, switcher default and full settings. */
interface MultiProjectSettings {
  enabled: boolean;
  picker_after_login: boolean;
  switcher_visible: boolean;
  default_project_code: string;
  allow_cross_project_links: boolean;
  portfolio_readonly: boolean;
  isolation: boolean;
  version: number;
  updated_at: string | null;
}
interface ProjectDirectoryItem {
  id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  is_active: boolean;
  is_member: boolean;
  is_default: boolean;
  site_count: number;
}
interface ProjectDirectory {
  settings: MultiProjectSettings;
  current_project_code: string;
  projects: ProjectDirectoryItem[];
}

export const useProjectDirectory = (enabled = true) => {
  const q = useQuery({
    queryKey: ["projectDirectory"],
    queryFn: ({ signal }) => api.get<ProjectDirectory>("/projects", { signal }),
    enabled,
  });
  // The current project is part of the shared-GET key: reads of one project never share a response with another's.
  const current = q.data?.current_project_code;
  useEffect(() => { if (current) setRequestScope({ project: current }); }, [current]);
  return q;
};

export const useSetDefaultProject = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.put<ProjectDirectory>("/projects/default", { body: { code } }),
    onSuccess: (data) => { setRequestScope({ project: data.current_project_code }); qc.setQueryData(["projectDirectory"], data); },
  });
};

/** Settings, Multi Project: the full switch set (GET and PUT /settings/multi-project, admin.settings, reason, If-Match, audited). */
type MultiProjectSettingsFull = MultiProjectSettings & { updated_by: { id: string; display_name: string; employee_id: string | null } | null };
export type MultiProjectSettingsInput = Omit<MultiProjectSettings, "version" | "updated_at"> & { reason: string };

export const useMultiProjectSettings = () =>
  useQuery({
    queryKey: ["multiProjectSettings"],
    queryFn: () => api.get<MultiProjectSettingsFull>("/settings/multi-project"),
  });

export function useSetMultiProjectSettings() {
  const qc = useQueryClient();
  return useMutation<MultiProjectSettingsFull, ApiError, { version: number; body: MultiProjectSettingsInput }>({
    mutationFn: ({ version, body }) => api.put("/settings/multi-project", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["multiProjectSettings"] });
      void qc.invalidateQueries({ queryKey: ["projectDirectory"] });
    },
  });
}

/** Session flag: the person has already chosen a project in this browser session, so the post-login picker does not ask again. */
const PROJECT_CHOSEN_KEY = "pmis.projectChosen";

/** Post-login picker: once per session, only when Multi Project and "ask after sign-in" are on and the person has more than one project. */
export function useProjectPickerRedirect(signedIn: boolean, pathname: string, navigate: (to: string, o?: { replace?: boolean }) => void) {
  const q = useProjectDirectory(signedIn);
  const d = q.data;
  useEffect(() => {
    if (!d || !d.settings.enabled || !d.settings.picker_after_login || d.projects.length < 2) return;
    if (pathname === "/projects") {
      sessionStorage.setItem(PROJECT_CHOSEN_KEY, "1");
      return;
    }
    if (sessionStorage.getItem(PROJECT_CHOSEN_KEY)) return;
    sessionStorage.setItem(PROJECT_CHOSEN_KEY, "1");
    navigate("/projects", { replace: true });
  }, [d, pathname, navigate]);
}
