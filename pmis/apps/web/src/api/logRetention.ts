import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

export type LogRetentionOverview = components['schemas']['LogRetentionOverview'];
export type MailOutboxRetention = components['schemas']['MailOutboxRetention'];

/** GET /settings/log-retention-overview (System Admin, read only): the retention window of every non-security log in one place. */
export const useLogRetentionOverview = () => useQuery({ queryKey: ['log-retention-overview'], queryFn: () => api.get<LogRetentionOverview>('/settings/log-retention-overview') });

/** PUT /settings/mail-outbox-retention (System Admin, reason, If-Match, audited): the only log retention edited on this screen. */
export const useSetMailOutboxRetention = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ version, body }: { version: number; body: { retention_days: number; reason: string } }) =>
      api.put<MailOutboxRetention>('/settings/mail-outbox-retention', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['log-retention-overview'] }); },
  });
};
