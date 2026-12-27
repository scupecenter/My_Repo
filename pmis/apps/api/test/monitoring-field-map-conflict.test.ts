import { describe, expect, it } from 'vitest';
import {
  monitoringConflictDecision, normaliseMonitoringFieldMap, normaliseMonitoringProviders,
  parseMonitoringWebhook,
} from '../src/integrations/monitoring-adapters';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';

describe('packages 40/55 point 6: field mapping + conflict', () => {
  it('custom field map reads the incident from mapped provider paths', () => {
    const ev = parseMonitoringWebhook('grafana',
      { incident: { id: 'INC-1', title: 'Down', status: 'resolved', sev: 'critical' } },
      { external_id: 'incident.id', summary: 'incident.title', state: 'incident.status', severity: 'incident.sev' });
    expect(ev).toMatchObject({ external_id: 'INC-1', state: 'resolved', severity: 'critical' });
  });
  it('unsafe field-map paths are dropped', () => {
    expect(normaliseMonitoringFieldMap({ external_id: 'a.b', summary: '../etc', bogus: 'x' }))
      .toEqual({ external_id: 'a.b' });
  });
  it('provider config carries field_map and conflict_policy', () => {
    const [cfg] = normaliseMonitoringProviders([{ provider: 'sentry', enabled: true,
      field_map: { external_id: 'data.issue.id' }, conflict_policy: 'keep_first' }]);
    expect(cfg?.field_map).toEqual({ external_id: 'data.issue.id' });
    expect(cfg?.conflict_policy).toBe('keep_first');
  });
  it('keep_first never reopens a resolved incident', () => {
    expect(monitoringConflictDecision('resolved', 'firing', 'keep_first')).toBe('ignore');
    expect(monitoringConflictDecision('resolved', 'firing', 'newest_wins')).toBe('apply');
    expect(monitoringConflictDecision(null, 'firing', 'keep_first')).toBe('apply');
  });
  it('catalog carries external monitoring, OFF by default', () => {
    const t = connectorTemplate('external_monitoring');
    expect(t?.config_defaults.enabled).toBe(false);
    expect(t?.secret_fields).toContain('secret');
  });
});
