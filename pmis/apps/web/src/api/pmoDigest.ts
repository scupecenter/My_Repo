import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** One change inside a digest group (GET /pmo/settings-digest). */
export interface PmoDigestChange {
  id: number;
  at: string;
  actor: { id: string; display_name: string; employee_id: string | null } | null;
  action: string;
  setting: string;
  reason: string | null;
  before: unknown;
  after: unknown;
  link: string;
}

export interface PmoDigestGroup { setting: string; count: number; changes: PmoDigestChange[] }

export interface PmoDigest {
  week: string;
  from: string;
  to: string;
  empty: boolean;
  truncated: boolean;
  change_count: number;
  groups: PmoDigestGroup[];
}

/** The weekly summary of PMO settings changes for the portfolio board, generated on demand. */
export const usePmoDigest = (week: string) =>
  useQuery({
    queryKey: ['pmo-settings-digest', week],
    queryFn: () => api.get<PmoDigest>('/pmo/settings-digest', { query: { week } }),
  });

export interface PmoDigestSettings {
  version: number;
  enabled: boolean;
  day: number;
  time: string;
  channel: 'in_app' | 'email';
  recipients: string[];
  unsubscribed: string[];
}

export type PmoDigestSettingsInput = Omit<PmoDigestSettings, 'version'> & { reason: string };

export const usePmoDigestSettings = () =>
  useQuery({
    queryKey: ['pmo-settings-digest-settings'],
    queryFn: () => api.get<PmoDigestSettings>('/pmo/settings-digest/settings'),
  });

/** Saves the digest's own settings (If-Match on the version, as on every other settings save). */
export const useSavePmoDigestSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoDigestSettings, ApiError, { input: PmoDigestSettingsInput; version: number }>({
    mutationFn: ({ input, version }) =>
      api.put<PmoDigestSettings>('/pmo/settings-digest/settings', { body: input, headers: { 'If-Match': `"${version}"` } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmo-settings-digest-settings'] }),
  });
};

export interface PmoDigestSendResult {
  week: string;
  sent: boolean;
  skipped: string | null;
  change_count: number;
  groups?: number;
  recipients?: string[];
  channel?: string;
}

/** The manual send to the board members (empty weeks are skipped, never sent). */
export const useSendPmoDigest = () => {
  const qc = useQueryClient();
  return useMutation<PmoDigestSendResult, ApiError, { week: string; reason: string; recipients?: string[]; channel?: 'in_app' | 'email' }>({
    mutationFn: ({ week, reason, recipients, channel }) =>
      api.post<PmoDigestSendResult>('/pmo/settings-digest/send', { body: { week, reason, ...(recipients ? { recipients } : {}), ...(channel ? { channel } : {}) } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmo-settings-digest'] }),
  });
};

/** A board member opts out of the digest. */
export const useUnsubscribePmoDigest = () => {
  const qc = useQueryClient();
  return useMutation<PmoDigestSettings, ApiError, void>({
    mutationFn: () => api.post<PmoDigestSettings>('/pmo/settings-digest/unsubscribe', { body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmo-settings-digest-settings'] }),
  });
};
