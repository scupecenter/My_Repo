import { api } from './client';
import { setPerfSettings, type PerfSettings } from '@/lib/perf';

export interface PerfSettingsResponse {
  items: string[];
  settingsKey: string;
  settings: PerfSettings;
  defaults: PerfSettings;
  layers: Array<{ scope: string; scope_id: string; value: Record<string, unknown>; version: number }>;
  scopes: string[];
  operations: Array<{ op: string; item: string; write: boolean }>;
  outOfScope: string[];
}

/** The caller's effective stored settings; applying them is what makes an admin edit take effect everywhere. */
export async function loadPerfSettings(project?: string): Promise<PerfSettingsResponse> {
  const r = await api.get<PerfSettingsResponse>('/perf/settings', { query: project ? { project } : undefined });
  setPerfSettings(r.settings);
  return r;
}

let bootLoad: Promise<PerfSettingsResponse | null> | null = null;
/** Once per session, after sign-in: stored settings replace the code defaults. Failure keeps the safe defaults. */
export function loadPerfSettingsOnce(): Promise<PerfSettingsResponse | null> {
  bootLoad ??= loadPerfSettings().catch((err: unknown) => { console.warn('[perf-settings-load] failed:', err instanceof Error ? err.name : 'unknown'); return null; });
  return bootLoad;
}

export async function savePerfSettings(scope: string, scopeId: string, value: Partial<PerfSettings>, reason: string) {
  const r = await api.put<{ scope: string; scope_id: string; version: number }>('/perf/settings', {
    body: { scope, scopeId, value, reason },
  });
  await loadPerfSettings().catch((err: unknown) => { console.warn('[perf-settings-reload] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  return r;
}

export async function rollbackPerfSettings(scope: string, scopeId: string, toVersion: number, reason: string) {
  const r = await api.post<{ scope: string; scope_id: string; version: number }>('/perf/settings/rollback', {
    body: { scope, scopeId, toVersion, reason },
  });
  await loadPerfSettings().catch((err: unknown) => { console.warn('[perf-settings-reload] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  return r;
}

export const exportPerfSettings = () => api.get<Record<string, unknown>>('/perf/settings/export');
export const perfPlan = (op: string, body: Record<string, unknown>) =>
  api.post<Record<string, unknown>>('/perf/plan', { body: { op, body } });
