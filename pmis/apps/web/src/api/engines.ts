import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];

/**
 * Engine package H (migrations 9930-9934): search, scoring, validation/contract, labels and
 * attachments. One client over the /engines door; screens register corpora, profiles, schemas
 * and labels instead of re-implementing ranking, banding, validation or label fallback.
 */
type EngineStatus = S['EngineStatus'];
type SearchCorpora = S['SearchCorpora'];
type ScoreProfiles = S['ScoreProfiles'];
type ContractSchemas = S['ContractSchemas'];
type LabelCatalogue = S['LabelCatalogue'];
type AttachmentProfiles = S['AttachmentProfiles'];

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


/** LINK-16: reference-gap health (gaps, NOT VALID FKs, exemptions,
 * delete rules) riding the existing engines entity-report door. */
export interface LinkReferenceHealth {
  gaps: { child_table: string; child_column: string }[];
  not_valid: { child_table: string; constraint: string; child_column: string;
    parent_table: string; orphans: number }[];
  exempted: number;
  delete_rules: { child_table: string; child_column: string;
    parent_table: string; on_delete: string }[];
}
export const useLinkReferenceHealth = () =>
  useQuery({ queryKey: [KEY, 'link-reference-health'],
    queryFn: async () => {
      const r = await api.get<{ link_reference_health: LinkReferenceHealth }>(
        '/engines/status', { query: { report: 'entity' } });
      return r.link_reference_health;
    } });
