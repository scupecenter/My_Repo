import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 30/58: OCR/ClamAV + VirusTotal/ICAP (OFF by default). */
export const useScanConnectorTest = () =>
  useMutation({ mutationFn: (key: string) => api.post("/documents/scan-connectors/test", { body: { key } }) });
export const useScanConnectorWipe = () =>
  useMutation({ mutationFn: (key: string) => api.post("/documents/scan-connectors/wipe", { body: { key } }) });
