import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];

/**
 * Engine package H (migrations 9930-9934): search, scoring, validation/contract, labels and
 * attachments. One client over the /engines door; screens register corpora, profiles, schemas
 * and labels instead of re-implementing ranking, banding, validation or label fallback.
 */
export type EngineStatus = S['EngineStatus'];
export type SearchCorpora = S['SearchCorpora'];
export type ScoreProfiles = S['ScoreProfiles'];
export type ContractSchemas = S['ContractSchemas'];
export type LabelCatalogue = S['LabelCatalogue'];
export type AttachmentProfiles = S['AttachmentProfiles'];

const KEY = 'engines';

export const useEngineStatus = () =>
  useQuery({ queryKey: [KEY, 'status'], queryFn: () => api.get<EngineStatus>('/engines/status') });

export const useSearchCorpora = () =>
  useQuery({ queryKey: [KEY, 'search', 'corpora'], queryFn: () => api.get<SearchCorpora>('/engines/search/corpora') });

export const useScoreProfiles = () =>
  useQuery({ queryKey: [KEY, 'scoring', 'profiles'], queryFn: () => api.get<ScoreProfiles>('/engines/scoring/profiles') });

export const useContractSchemas = () =>
  useQuery({ queryKey: [KEY, 'contracts', 'schemas'], queryFn: () => api.get<ContractSchemas>('/engines/contracts/schemas') });

export const useLabels = (namespace?: string, prefix?: string) =>
  useQuery({
    queryKey: [KEY, 'labels', namespace, prefix],
    queryFn: () => api.get<LabelCatalogue>('/engines/labels', { query: { namespace, prefix } }),
  });

export const useAttachmentProfiles = () =>
  useQuery({
    queryKey: [KEY, 'attachments', 'profiles'],
    queryFn: () => api.get<AttachmentProfiles>('/engines/attachments/profiles'),
  });

