import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type InvoiceMatchRuleSettings = S['InvoiceMatchRuleSettings'];
export type InvoiceMatchRuleSettingsInput = S['InvoiceMatchRuleSettingsInput'];
/** ENG-22: the invoice match rule switch (Settings > Workflow). */
export const useInvoiceMatchRuleSettings = () => useQuery({ queryKey: ['invoice-match-rule-settings'], queryFn: () => api.get<InvoiceMatchRuleSettings>('/finance-hub/invoice-match-rule/settings') });
export const useSetInvoiceMatchRuleSettings = () => {
  const qc = useQueryClient();
  return useMutation<InvoiceMatchRuleSettings, ApiError, { version: number } & InvoiceMatchRuleSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/finance-hub/invoice-match-rule/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['invoice-match-rule-settings'] }); },
  });
};
