import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 30/58: OCR/ClamAV + VirusTotal/ICAP (OFF by default). */
export const useScanConnectorTest = () =>
  useMutation({ mutationFn: (key: string) => api.post("/documents/scan-connectors/test", { body: { key } }) });
export const useScanConnectorWipe = () =>
  useMutation({ mutationFn: (key: string) => api.post("/documents/scan-connectors/wipe", { body: { key } }) });
export const useScanConnectorSave = () =>
  useMutation({ mutationFn: (body: { key: string; api_key?: string; config?: Record<string, unknown> }) =>
    api.post("/documents/scan-connectors/save", { body }) });
export const useScanConnectorDeliveries = () =>
  useMutation({ mutationFn: (body: { limit?: number; cursor?: string }) =>
    api.post("/documents/scan-connectors/deliveries", { body }) });
