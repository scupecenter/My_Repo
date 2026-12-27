import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 29/44/56: OSS/NMS, SNMP/Syslog, Kafka/MQTT (OFF by default). */
export interface OmUnmapped { id: string; source_ref: string; severity: string; alarm_code: string | null; started_at: string; occurrence_count: number }
export const useOmUnmapped = () =>
  useQuery({ queryKey: ["om-connector-unmapped"], queryFn: () => api.get<OmUnmapped[]>("/om/operations/connector/unmapped") });
export const useOmConnectorTest = () =>
  useMutation({ mutationFn: (key: string) => api.post("/om/operations/connector/test", { body: { key } }) });
export const useOmResolveUnmapped = () =>
  useMutation({ mutationFn: (body: Record<string, unknown>) => api.post("/om/operations/connector/unmapped/resolve", { body }) });
export interface OmConnectorConfig { [key: string]: Record<string, unknown> }
export const useOmConnectorConfig = () =>
  useQuery({ queryKey: ["om-connector-config"], queryFn: () => api.get<OmConnectorConfig>("/om/operations/connector/config") });
export const useOmConnectorSave = () =>
  useMutation({ mutationFn: (body: Record<string, unknown>) => api.put("/om/operations/connector/config", { body }) });
export const useOmConnectorWipe = () =>
  useMutation({ mutationFn: (key: string) => api.post("/om/operations/connector/wipe", { body: { key } }) });
