import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 30/58: OCR/ClamAV + VirusTotal/ICAP (OFF by default, sealed secret, Test fingerprint gate). */
export interface ScanConnectorState {
  key: string;
  config: Record<string, unknown>;
  secret_set: boolean;
  fingerprint: string;
  gate_ok: boolean;
  gate_error: string | null;
}
export interface ScanDelivery {
  id: string;
  connector_key: string;
  kind: string;
  status: string;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
}
export const useScanConnectorRead = () =>
  useMutation({ mutationFn: (key: string) =>
    api.post("/documents/scan-connectors/read", { body: { key } }) as Promise<ScanConnectorState> });
export const useScanConnectorTest = () =>
  useMutation({ mutationFn: (key: string) =>
    api.post("/documents/scan-connectors/test", { body: { key } }) as Promise<{ key: string; ok: boolean; detail: string; fingerprint: string }> });
export const useScanConnectorWipe = () =>
  useMutation({ mutationFn: (key: string) =>
    api.post("/documents/scan-connectors/wipe", { body: { key } }) as Promise<{ key: string; wiped: boolean }> });
export const useScanConnectorSave = () =>
  useMutation({ mutationFn: (body: { key: string; api_key?: string; clear_secret?: boolean; config?: Record<string, unknown> }) =>
    api.post("/documents/scan-connectors/save", { body }) as Promise<ScanConnectorState> });
export const useScanConnectorDeliveries = () =>
  useMutation({ mutationFn: (body: { limit?: number; cursor?: string }) =>
    api.post("/documents/scan-connectors/deliveries", { body }) as Promise<{ items: ScanDelivery[]; next_cursor: string | null }> });
export const useScanConnectorRetry = () =>
  useMutation({ mutationFn: () =>
    api.post("/documents/scan-connectors/deliveries/retry", { body: {} }) as Promise<{ claimed: number; delivered: number; failed: number; skipped?: string }> });
export const useScanConnectorRequeue = () =>
  useMutation({ mutationFn: (id: string) =>
    api.post("/documents/scan-connectors/deliveries/requeue", { body: { id } }) as Promise<{ ok: boolean }> });
