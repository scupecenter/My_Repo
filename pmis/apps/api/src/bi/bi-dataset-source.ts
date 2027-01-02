import type { AuthContext } from '../auth/auth.types';

/**
 * The one integration point of the BI feed (migration 1701, docs/spec/bi-feed.md). The feed does not know where its datasets come from: it asks a source. The Report Center
 * is one source (bi-report-center.source.ts, a separate step); with no source the feed lists nothing. Removing the feed means deleting the bi folder and the two spreads
 * of bi.providers.ts in app.module.ts; nothing else in the system imports it.
 */
export interface BiDatasetInfo { key: string; group: string; title_en: string; title_ar: string }
export interface BiColumn { code: string; label_en: string; kind: 'text' | 'number' | 'date' }
export interface BiDatasetRead { as_of: string; truncated: boolean; columns: BiColumn[]; rows: Record<string, unknown>[] }
export interface BiReadParams { region_id?: number; from?: string; to?: string }

export interface BiDatasetSource {
  /** The datasets the caller may read. */
  list(auth: AuthContext): Promise<BiDatasetInfo[]>;
  /** All rows of one dataset under the caller's own rights and regions, or null for an unknown or hidden key. The feed pages and caps them. */
  read(auth: AuthContext, key: string, params: BiReadParams): Promise<BiDatasetRead | null>;
}

export const BI_DATASET_SOURCE = Symbol('BI_DATASET_SOURCE');

/** The default source: no datasets. */
export class EmptyBiDatasetSource implements BiDatasetSource {
  async list(): Promise<BiDatasetInfo[]> { return []; }
  async read(): Promise<BiDatasetRead | null> { return null; }
}
