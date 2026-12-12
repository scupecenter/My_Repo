import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];

/**
 * Engine package H (migrations 10710-10714): search, scoring, validation/contract, labels and
 * attachments. One client over the /engines door; screens register corpora, profiles, schemas
 * and labels instead of re-implementing ranking, banding, validation or label fallback.
 */
export type EngineStatus = S['EngineStatus'];
export type SearchCorpora = S['SearchCorpora'];
export type SearchEngineResult = S['SearchEngineResult'];
export type ScoreProfiles = S['ScoreProfiles'];
export type ScoreEvaluation = S['ScoreEvaluation'];
export type ContractSchemas = S['ContractSchemas'];
export type ContractValidation = S['ContractValidation'];
export type LabelCatalogue = S['LabelCatalogue'];
export type LabelResolution = S['LabelResolution'];
export type AttachmentProfiles = S['AttachmentProfiles'];
export type AttachmentRecord = S['AttachmentRecord'];

const KEY = 'engines';

export const useEngineStatus = () =>
  useQuery({ queryKey: [KEY, 'status'], queryFn: () => api.get<EngineStatus>('/engines/status') });

export const useSearchCorpora = () =>
  useQuery({ queryKey: [KEY, 'search', 'corpora'], queryFn: () => api.get<SearchCorpora>('/engines/search/corpora') });

export const useEngineSearch = (q: string, corpora?: string, limit = 10) =>
  useQuery({
    queryKey: [KEY, 'search', q, corpora, limit],
    queryFn: () => api.get<SearchEngineResult>('/engines/search', { query: { q, corpora, limit } }),
    enabled: q.trim().length >= 2,
  });

export const useScoreProfiles = () =>
  useQuery({ queryKey: [KEY, 'scoring', 'profiles'], queryFn: () => api.get<ScoreProfiles>('/engines/scoring/profiles') });

export const useContractSchemas = () =>
  useQuery({ queryKey: [KEY, 'contracts', 'schemas'], queryFn: () => api.get<ContractSchemas>('/engines/contracts/schemas') });

export const useLabels = (namespace?: string, prefix?: string) =>
  useQuery({
    queryKey: [KEY, 'labels', namespace, prefix],
    queryFn: () => api.get<LabelCatalogue>('/engines/labels', { query: { namespace, prefix } }),
  });

export const useResolveLabel = (key: string, locale: 'en' | 'ar') =>
  useQuery({
    queryKey: [KEY, 'labels', 'resolve', key, locale],
    queryFn: () => api.get<LabelResolution>('/engines/labels/resolve', { query: { key, locale } }),
    enabled: key.length > 0,
  });

export const useAttachmentProfiles = () =>
  useQuery({
    queryKey: [KEY, 'attachments', 'profiles'],
    queryFn: () => api.get<AttachmentProfiles>('/engines/attachments/profiles'),
  });

export const useAttachments = (ownerType: string, ownerId: string) =>
  useQuery({
    queryKey: [KEY, 'attachments', ownerType, ownerId],
    queryFn: () =>
      api.get<{ items: AttachmentRecord[] }>('/engines/attachments', {
        query: { owner_type: ownerType, owner_id: ownerId },
      }),
    enabled: ownerType.length > 0 && ownerId.length > 0,
  });

function useEngineMutation<T, B>(fn: (body: B) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export const useRegisterCorpus = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/search/corpora', { body }));
export const useIndexSearchEntry = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/search/index', { body }));
export const useSaveScoreProfile = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/scoring/profiles', { body }));
export const useEvaluateScore = () =>
  useEngineMutation((body: Record<string, unknown>) =>
    api.post<ScoreEvaluation>('/engines/scoring/evaluate', { body }),
  );
export const useSaveContractSchema = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/contracts/schemas', { body }));
export const useValidateContract = () =>
  useEngineMutation((body: Record<string, unknown>) =>
    api.post<ContractValidation>('/engines/contracts/validate', { body }),
  );
export const useUpsertLabel = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/labels', { body }));
export const useSaveAttachmentProfile = () =>
  useEngineMutation((body: Record<string, unknown>) => api.post('/engines/attachments/profiles', { body }));
export const useRegisterAttachment = () =>
  useEngineMutation((body: Record<string, unknown>) =>
    api.post<AttachmentRecord>('/engines/attachments', { body }),
  );
