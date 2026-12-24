import { api } from './client';
import type { AutomationSuiteSettings as AutomationSuiteConfig } from '../../../../packages/contracts/src/shared/automation-suite.types';

export type { AutomationSuiteConfig };


interface AutomationSuiteSettings {
  config: AutomationSuiteConfig;
  version: number;
  has_jira_token: boolean;
}

export const getAutomationSuite = () =>
  api.get<AutomationSuiteSettings>('/settings/automation-suite');

export const saveAutomationSuite = (
  config: AutomationSuiteConfig, version: number, reason: string,
  jiraToken?: string, clearJiraToken?: boolean,
) => api.put<AutomationSuiteSettings>('/settings/automation-suite', {
  body: { config, reason, jira_token: jiraToken || undefined, clear_jira_token: clearJiraToken || undefined },
  version,
});

export const runAutomationSuite = (reason: string) =>
  api.post<Record<string, unknown>>('/automation-suite/runs', { body: { reason } });

export const approveAutomationAlert = (token: string, action: 'approve' | 'dismiss') =>
  api.post<{ id: string; status: string }>('/automation-suite/alert-decisions', { body: { token, action } });

export interface AutoAlert {
  id: string; source_kind: string; source_id: string; title: string;
  expires_at: string; lead_hours: number; status: string; channels: Record<string, unknown>;
}
export const listAutoAlerts = () =>
  api.get<{ alerts: AutoAlert[] }>('/automation-suite/alerts');

export interface CompliancePack {
  id: string; trigger_kind: string; title: string; status: string;
  sha256: string | null; signer: string | null; archived_at: string | null; error: string | null;
}
export const listCompliancePacks = () =>
  api.get<{ packs: CompliancePack[] }>('/automation-suite/compliance-packs');

export interface ReconciliationRun {
  id: string; status: string; diff_count: number; notified: boolean;
  error: string | null; started_at: string; finished_at: string | null;
  report: { diffs?: { source: string; kind: string; key: string; detail: string }[] };
}
export const listReconciliationRuns = () =>
  api.get<{ runs: ReconciliationRun[] }>('/automation-suite/reconciliation-runs');

export const saveGateWatch = (body: {
  gate_key: string; subject_id: string; title: string; due_at: string; reason: string;
}) => api.post('/automation-suite/gate-watches', { body });

export interface ReadinessCheck { key: string; ok: boolean; detail: string }
export interface ActivationReadiness {
  ready: boolean; checks: ReadinessCheck[];
  reconciliation_enabled: boolean; reconciliation_auto_fix_enabled: boolean;
}
export const getActivationReadiness = () =>
  api.get<ActivationReadiness>('/settings/automation-suite/readiness');
export const activateAllAutomation = (reason: string) =>
  api.post<{ activated: boolean; checks: ReadinessCheck[] }>('/settings/automation-suite/activate-all', { body: { reason } });
