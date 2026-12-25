import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { WorkspaceKey } from "@/lib/workspaceRouting";

/** O&M workspace (migration 999727, carrier 8/8): off by default (om.workspace). */
export interface OmWorkspaceView {
  enabled: boolean;
  workspaces: { key: WorkspaceKey; label_en: string; label_ar: string; route: string }[];
  default_workspace: WorkspaceKey;
  external: boolean;
  ask: { visible: boolean; can_execute: false };
  dashboard: {
    stage_counts: Record<string, number>;
    site_hub_route: string;
    mobile_route: string;
    qr_route: string;
    share_via_existing_share_links: boolean;
    customer_links_enabled: boolean;
  };
  settings: { key: string; screen: string | null; enabled?: boolean; value?: unknown }[];
}

export const useOmWorkspace = () =>
  useQuery({
    queryKey: ["om-workspace"],
    queryFn: () => api.get<OmWorkspaceView>("/dashboard/om-workspace"),
    staleTime: 60_000,
    retry: false,
  });

export interface OmTransitionInput {
  site_id: string;
  to_stage: string;
  reason: string;
  payload?: Record<string, unknown>;
}

export const useOmTransition = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, OmTransitionInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/transition", { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["om-workspace"] }),
  });
};

export interface OmCheckinInput {
  site_id: string;
  qr_token_ref?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  source?: "web" | "mobile" | "offline";
  work_ref?: string | null;
}

export const useOmCheckin = () =>
  useMutation<Record<string, unknown>, ApiError, OmCheckinInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/checkin", { body: b }),
  });

export interface OmEscalateInput {
  site_id: string;
  direction: "out" | "in";
  committee_id?: string | null;
  reason: string;
  payload?: Record<string, unknown>;
}

export const useOmEscalate = () =>
  useMutation<Record<string, unknown>, ApiError, OmEscalateInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/escalate", { body: b }),
  });
