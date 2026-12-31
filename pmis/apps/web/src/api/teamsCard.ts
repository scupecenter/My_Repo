import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** CON-07: Teams webhook card format facts (Adaptive Card; retired-host rule). */
export interface TeamsCardFormat {
  format: string;
  envelope: string;
  content_type: string;
  legacy_message_card_enabled: boolean;
  retired_host_suffix: string;
  workflows_hosts: string[];
  help: string;
}

export const useTeamsCardFormat = () =>
  useQuery({
    queryKey: ['teams-card-format'],
    retry: false,
    queryFn: () => api.get<TeamsCardFormat>('/settings/integrations/external/teams/card-format'),
  });

/** Client-side mirror of the server rule, for an instant warning while typing. */
export function isRetiredTeamsWebhookUrl(raw: string): boolean {
  try {
    const h = new URL(raw).hostname.toLowerCase();
    return h === 'webhook.office.com' || h.endsWith('.webhook.office.com');
  } catch {
    return false;
  }
}
