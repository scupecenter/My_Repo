import { useMutation, useQuery } from '@tanstack/react-query';
import { api, downloadFile, type ApiError } from './client';

/** C1-11 (migration 10302): the full settings export/import (E3). */

export interface TransferEntry {
  key: string;
  value: unknown;
  scope: 'global' | 'system' | 'project' | 'user';
  scope_project?: string | null;
  scope_user?: string | null;
}

export interface TransferFile {
  schema_version: number;
  exported_at: string;
  exported_by: string | null;
  settings: TransferEntry[];
  excluded_device_rows: number;
}

export interface TransferChange {
  key: string;
  scope: string;
  scope_project?: string | null;
  scope_user?: string | null;
  before: unknown;
  after: unknown;
}

export interface TransferRejection { key: string; reason: string }

export interface TransferPreview {
  preview_id: string;
  preview_hash: string;
  countdown_seconds: number;
  validated_at: string;
  expires_at: string;
  to_apply: TransferChange[];
  rejected: TransferRejection[];
}

export interface TransferLogItem {
  id: string;
  actor_id: string | null;
  direction: string;
  schema_version: number;
  keys_count: number;
  applied_count: number;
  rejected_count: number;
  reason: string | null;
  created_at: string;
}

export const useTransferLog = () =>
  useQuery({ queryKey: ['settingsTransferLog'], queryFn: () => api.get<{ items: TransferLogItem[] }>('/settings/transfer/log') });

export function useValidateTransfer() {
  return useMutation<TransferPreview, ApiError, TransferFile>({
    mutationFn: (body) => api.post('/settings/transfer/import/validate', { body }),
  });
}

export function useApplyTransfer() {
  return useMutation<{ applied: { key: string; scope: string }[]; rejected: TransferRejection[]; preview_hash: string }, ApiError, { preview_id: string; reason: string; confirmed: true }>({
    mutationFn: (body) => api.post('/settings/transfer/import/apply', { body }),
  });
}

export async function downloadSettingsTransfer(): Promise<string> {
  return downloadFile('/settings/transfer/export');
}
