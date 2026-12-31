import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface PrivateDestinationRow {
  host: string;
  port?: number;
  kinds?: string[];
  ca_pem?: string;
  mtls_cert_pem?: string;
  has_mtls_key?: boolean;
  mtls_key?: string;
  owner?: string;
  expires_at?: string;
}

export interface PrivateDestinations {
  kinds: string[];
  rows: PrivateDestinationRow[];
  readiness?: { kind: string; rows: number; active_rows: number; expired_rows: number; with_ca: number; with_mtls: number; blockers: string[] }[];
}

export const usePrivateDestinations = () =>
  useQuery({
    queryKey: ['private-destinations'],
    retry: false,
    queryFn: () => api.get<PrivateDestinations>('/settings/security/private-destinations'),
  });

export const useSavePrivateDestinations = () => {
  const qc = useQueryClient();
  return useMutation<PrivateDestinations, Error, { rows: PrivateDestinationRow[]; reason: string }>({
    mutationFn: (body) => api.put<PrivateDestinations>('/settings/security/private-destinations', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['private-destinations'] }),
  });
};

export const useTestPrivateDestination = () =>
  useMutation<{ ok: boolean; detail: string; private_row_matched: boolean }, Error, { url: string; kind: string }>({
    mutationFn: (body) => api.post('/settings/security/private-destinations/test', { body }),
  });
