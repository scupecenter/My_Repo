import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** SEC-VIDEO14-P4: the dedicated payment-guard Settings and dual-approval exceptions. */
export interface PaymentGuardSettings {
  block_payment: boolean;
  require_order_or_contract: boolean;
  require_receipt: boolean;
  tolerance_amount: number;
  tolerance_pct: number;
  rounding_minor_units: number;
  require_currency_match: boolean;
  default_currency: string;
  payment_milestones: boolean;
  exception_enabled: boolean;
  exception_required_approvals: number;
  exception_reason_min_length: number;
  exception_expiry_days: number;
  exception_approver_module: string;
  deduct_advance: boolean;
  retention_pct: number;
}

export interface PaymentGuardSettingsDto {
  settings: PaymentGuardSettings;
  defaults: PaymentGuardSettings;
  can_edit: boolean;
  version: number;
}

export interface PaymentGuardException {
  id: string;
  invoice_entity_id: string;
  max_amount: number;
  claimed_amount: number | null;
  payable_before: number | null;
  currency: string;
  reason: string;
  requested_by: string;
  required_approvals: number;
  approvals: number;
  status: 'pending' | 'approved' | 'used' | 'expired' | 'revoked';
  can_approve: boolean;
  expires_at: string | null;
  used_at: string | null;
  created_at: string;
}

export interface PaymentGuardRestorePreview {
  key: string;
  current: PaymentGuardSettings | null;
  default: PaymentGuardSettings | null;
  changed: boolean;
}

export const usePaymentGuardSettings = () =>
  useQuery({
    queryKey: ['payment-guard', 'settings'],
    queryFn: () => api.get<PaymentGuardSettingsDto>('/finance-hub/payment-guard/settings'),
  });

export const useSavePaymentGuardSettings = () => {
  const qc = useQueryClient();
  return useMutation<PaymentGuardSettingsDto, ApiError,
    { settings: PaymentGuardSettings; reason: string; version: number }>({
    mutationFn: (body) => api.put('/finance-hub/payment-guard/settings',
      { version: body.version, body: { settings: body.settings, reason: body.reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-guard'] }); },
  });
};

export const usePaymentGuardRestorePreview = (enabled: boolean) =>
  useQuery({
    queryKey: ['payment-guard', 'restore-preview'],
    enabled,
    queryFn: () => api.get<PaymentGuardRestorePreview>(
      '/finance-hub/payment-guard/settings/restore-preview'),
  });

export const useRestorePaymentGuardDefaults = () => {
  const qc = useQueryClient();
  return useMutation<PaymentGuardSettingsDto, ApiError, { reason: string; version: number }>({
    mutationFn: (body) => api.post('/finance-hub/payment-guard/settings/restore-defaults',
      { version: body.version, body: { reason: body.reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-guard'] }); },
  });
};

export const usePaymentGuardExceptions = () =>
  useQuery({
    queryKey: ['payment-guard', 'exceptions'],
    queryFn: () => api.get<{ can_approve: boolean; items: PaymentGuardException[] }>(
      '/finance-hub/payment-guard/exceptions'),
  });

export const useRequestPaymentGuardException = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError,
    { invoice_entity_id: string; amount: number; currency: string; reason: string }>({
    mutationFn: (body) => api.post('/finance-hub/payment-guard/exceptions', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-guard'] }); },
  });
};

export const useApprovePaymentGuardException = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/finance-hub/payment-guard/exceptions/${id}/approve`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-guard'] }); },
  });
};

export const useRevokePaymentGuardException = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/finance-hub/payment-guard/exceptions/${id}/revoke`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-guard'] }); },
  });
};
