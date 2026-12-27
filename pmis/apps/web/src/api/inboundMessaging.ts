import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import {
  buildInboundMessagesRequest, buildInboundReportRequest, buildInboundSettingsRequest,
  buildInboundTestRequest, buildInboundWipeRequest, type InboundMessagingState,
} from "../../../connectmobile/src/inbound-messaging";

/** Package 45: inbound WhatsApp/Telegram/SMS/SMPP (OFF by default, sealed write-only secrets). */
interface InboundSettings {
  enabled: boolean;
  smpp_host: string | null;
  smpp_port: number;
  smpp_tls: boolean;
  smpp_system_id: string | null;
  whatsapp_phone_number_id: string | null;
  allow_inbound_decisions: boolean;
  ref_fields: string[];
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
  useQuery({ queryKey: KEY, queryFn: () => api.get<InboundSettings>(buildInboundSettingsRequest().path) });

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
    mutationFn: (state: InboundMessagingState) => {
      const req = buildInboundTestRequest(state);
      return api.post<InboundTestResult>(req.path, { body: req.body ?? {} });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useInboundWipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => {
      const req = buildInboundWipeRequest(reason);
      return api.post(req.path, { body: req.body ?? {} });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export interface InboundMessageRow {
  id: string;
  channel: string;
  provider_message_id: string;
  sender: string;
  command: string;
  ref: string | null;
  register_record_id: string | null;
  register_key: string | null;
  apply_state: string;
  apply_detail: string | null;
  attempts: number;
  created_at: string;
}
interface InboundMessagesPage {
  items: InboundMessageRow[];
  next_cursor: { before: string; before_id: string } | null;
}

export function useInboundMessages(cursor: { before: string; before_id: string } | null) {
  return useQuery({
    queryKey: [...KEY, "messages", cursor?.before_id ?? "first"],
    queryFn: () => api.get<InboundMessagesPage>(
      buildInboundMessagesRequest(50, cursor?.before, cursor?.before_id).path),
  });
}

/** Report Center inbound report, through the one mobile request builder. */
export function useInboundReport() {
  return useMutation({
    mutationFn: () => {
      const req = buildInboundReportRequest();
      return api.post(req.path, { body: req.body ?? {} });
    },
  });
}
