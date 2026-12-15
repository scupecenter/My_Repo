import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO-15 (migration 9614): the connector registry, the wiring verification and the unified error states. */
export type PmoConnector = S["PmoConnector"];
export type PmoConnectorState = S["PmoConnectorState"];
export type PmoConnectorHealth = S["PmoConnectorHealth"];
export type PmoConnectorErrorCode = S["PmoConnectorErrorCode"];
export type PmoWiringStatus = S["PmoWiringStatus"];
export type PmoWiringModule = S["PmoWiringModule"];
export type PmoWiringLink = S["PmoWiringLink"];
export type PmoErrorStates = S["PmoErrorStates"];
export type PmoConnectorUpdateInput = S["PmoConnectorUpdateInput"];
export type PmoWiringCheckList = S["PmoWiringCheckList"];

export const usePmoConnectors = () =>
  useQuery({
    queryKey: ["pmoConnectors"],
    queryFn: () => api.get<PmoConnector[]>("/pmo-integration/connectors"),
  });

export const usePmoWiring = () =>
  useQuery({
    queryKey: ["pmoWiring"],
    queryFn: () => api.get<PmoWiringStatus>("/pmo-integration/wiring"),
  });

export const usePmoErrorStates = () =>
  useQuery({
    queryKey: ["pmoErrorStates"],
    queryFn: () => api.get<PmoErrorStates>("/pmo-integration/error-states"),
  });

export function useVerifyPmoWiring() {
  const qc = useQueryClient();
  return useMutation<PmoWiringStatus, ApiError, void>({
    mutationFn: () => api.post("/pmo-integration/wiring/verify", { body: {} }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pmoWiring"] });
      void qc.invalidateQueries({ queryKey: ["pmoErrorStates"] });
      void qc.invalidateQueries({ queryKey: ["pmoWiringChecks"] });
    },
  });
}

export function useUpdatePmoConnector(key: string) {
  const qc = useQueryClient();
  return useMutation<PmoConnector, ApiError, PmoConnectorUpdateInput>({
    mutationFn: (body) => api.patch(`/pmo-integration/connectors/${key}`, { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pmoConnectors"] });
      void qc.invalidateQueries({ queryKey: ["pmoWiring"] });
      void qc.invalidateQueries({ queryKey: ["pmoErrorStates"] });
    },
  });
}

export const usePmoWiringChecks = () =>
  useQuery({
    queryKey: ["pmoWiringChecks"],
    queryFn: () => api.get<PmoWiringCheckList>("/pmo-integration/wiring/checks"),
  });
