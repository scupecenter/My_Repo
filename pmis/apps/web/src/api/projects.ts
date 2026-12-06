import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Multi Project (contract 0.15.7222): picker directory, switcher default and full settings. */
export interface MultiProjectSettings {
  enabled: boolean;
  picker_after_login: boolean;
  switcher_visible: boolean;
  default_project_code: string;
  allow_cross_project_links: boolean;
  portfolio_readonly: boolean;
  version: number;
  updated_at: string | null;
}
export interface ProjectDirectoryItem {
  id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  is_active: boolean;
  is_member: boolean;
  is_default: boolean;
  site_count: number;
}
export interface ProjectDirectory {
  settings: MultiProjectSettings;
  current_project_code: string;
  projects: ProjectDirectoryItem[];
}

export const useProjectDirectory = (enabled = true) =>
  useQuery({
    queryKey: ["projectDirectory"],
    queryFn: () => api.get<ProjectDirectory>("/projects"),
    enabled,
  });

export const useSetDefaultProject = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.put<ProjectDirectory>("/projects/default", { body: { code } }),
    onSuccess: (data) => qc.setQueryData(["projectDirectory"], data),
  });
};
