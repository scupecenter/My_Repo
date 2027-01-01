import { describe, expect, it } from 'vitest';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';
import { connectorTemplate, visibleConnectorTemplates } from '../src/integrations/framework/connector-templates';

/** Batch 1E INT: scheduler codes exist; every visible tile has a runtime; ITSM split. */
describe('INT batch 1E', () => {
  it('registers every background sender code', () => {
    for (const code of ['teams_dispatch', 'slack_dispatch', 'mobile_push', 'inbound_pull',
      'om_connector', 'connector_retry', 'itsm_sync', 'mailbox_sync', 'ai_eval_scheduled'] as const) {
      expect(JOB_REGISTRY_CODES).toContain(code);
    }
  });
  it('every visible connector tile resolves a settings and test route', () => {
    for (const t of visibleConnectorTemplates()) {
      expect(t.runtime?.settings_route).toBeTruthy();
      expect(t.runtime?.test_route).toBeTruthy();
    }
    expect(connectorTemplate('servicenow')?.runtime?.job_code).toBe('itsm_sync');
    expect(connectorTemplate('zendesk')?.runtime?.job_code).toBe('itsm_sync');
    expect(connectorTemplate('stripe-paypal')).toBeNull();
    // Row 54 supersedes INT-15: one payments tile (Stripe + PayPal), OFF by
    // default, with a resolving settings/test runtime.
    const payments = connectorTemplate('payments');
    expect(payments?.default_enabled).toBe(false);
    expect(payments?.runtime?.settings_route).toBe('/settings/integrations/connections/payments');
    expect(payments?.runtime?.test_route).toBe('/settings/integrations/connections/payments/test');
    for (const key of ['stripe', 'paypal', 'payment', 'checkout']) {
      expect(connectorTemplate(key)).toBeNull();
    }
    expect(connectorTemplate('erp')?.runtime?.job_code).toBe('ext_sync');
  });
});
