import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

/** N-063: the messenger channels (WhatsApp, SMS, Telegram, mock). Every channel is off by default and has no key; the key is write-only (has_key only). */
type ChannelKey = "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
interface CustomChannelDefinition { key: string; label_en: string; label_ar: string; endpoint: string; method: "POST" | "PUT"; auth: string; sender: string; payload_template: string; templates: Record<string, string>; events: string[]; max_text: number; max_attempts: number; backoff_minutes: number[] }

interface OutboundChannel {
  channel: ChannelKey;
  enabled: boolean;
  provider: string;
  definition?: Partial<CustomChannelDefinition>;
  sender: string;
  has_key: boolean;
  /** send to the profile phone of the person a notice is for (whatsapp and sms only) */
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
  updated_at: string | null;
  queued: number;
  held: number;
  sent_24h: number;
  dead_24h: number;
  last_error: string | null;
}

export interface OutboundChannelsOverview {
  master_enabled: boolean;
  locked: boolean;
  channels: OutboundChannel[];
}

const BASE = "/settings/integrations/outbound";

export const useOutboundChannels = () =>
  useQuery({ queryKey: ["outboundChannels"], queryFn: () => api.get<OutboundChannelsOverview>(`${BASE}/channels`) });

