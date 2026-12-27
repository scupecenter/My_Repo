import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Package 45: inbound WhatsApp/Telegram/SMS/SMPP (OFF by default, sealed write-only secrets). */
export interface InboundSettings {
  enabled: boolean;
  smpp_host: string | null;
  smpp_port: number;
  smpp_system_id: string | null;
  whatsapp_phone_number_id: string | null;
  allow_inbound_decisions: boolean;
  sender_map: { channel: string; from: string; user_id: string }[];
  last_test: { fingerprint: string; ok: boolean; at: string } | null;
  has_secret: Record<string, boolean>;
  fingerprint: string;
  test_matches: boolean;
}
export interface InboundTestResult {
  ok: boolean;
  checks: Record<string, { state: string; detail: string }>;
  enabled: boolean;
  fingerprint: string;
}

const KEY = ["inboundMessaging"];
const BASE = "/notifications/inbound";

export const useInboundSettings = () =>
  useQuery({ queryKey: KEY, queryFn: () => api.get<InboundSettings>(`${BASE}/settings`) });

export function useSaveInboundSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<InboundSettings>(`${BASE}/settings`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useInboundTest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<InboundTestResult>(`${BASE}/test`, { body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useInboundWipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => api.post(`${BASE}/wipe`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
