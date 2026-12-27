import { describe, expect, it } from 'vitest';
import {
  jiraActivationProof, jiraActivationProofValid, jiraProofIdentity,
} from '../src/integrations/external-integrations.service';

/** Package 18 (Jira): the activation proof binds the exact tested identity. */
describe('jira activation proof identity binding', () => {
  const key = Buffer.alloc(32, 7);
  const exp = Date.now() + 60_000;
  const config = {
    auth_email: 'Admin@Example.com', webhook_enabled: true,
    webhook_url: 'https://pmis.example.com/integrations/jira/webhook',
  };
  const secret = JSON.stringify({ api_token: 'token-1', webhook_secret: 'hook-1' });
  const identity = jiraProofIdentity(config, secret);
  const proof = jiraActivationProof(key, 'https://example.atlassian.net/', 'OPS', 'token-1', exp, identity);

  it('accepts the exact tested base, project, token and identity', () => {
    expect(jiraActivationProofValid(key, proof, 'https://example.atlassian.net', 'OPS', 'token-1', identity)).toBe(true);
  });

  it('refuses a different auth email, webhook URL, webhook switch or webhook secret', () => {
    const variants = [
      jiraProofIdentity({ ...config, auth_email: 'other@example.com' }, secret),
      jiraProofIdentity({ ...config, webhook_url: 'https://evil.example.com/hook' }, secret),
      jiraProofIdentity({ ...config, webhook_enabled: false }, secret),
      jiraProofIdentity(config, JSON.stringify({ api_token: 'token-1', webhook_secret: 'hook-2' })),
    ];
    for (const variant of variants) {
      expect(jiraActivationProofValid(key, proof, 'https://example.atlassian.net', 'OPS', 'token-1', variant)).toBe(false);
    }
  });

  it('refuses an expired proof and a legacy proof', () => {
    expect(jiraActivationProofValid(key, proof, 'https://example.atlassian.net', 'OPS', 'token-1', identity, exp + 1)).toBe(false);
    expect(jiraActivationProofValid(key, { ...proof, v: 2 }, 'https://example.atlassian.net', 'OPS', 'token-1', identity)).toBe(false);
  });
  it('refuses changed webhook events, JQL, direction or project mapping', () => {
    const variants = [
      jiraProofIdentity({ ...config, webhook_events: ['jira:issue_created'] }, secret),
      jiraProofIdentity({ ...config, webhook_jql: 'project = NET' }, secret),
      jiraProofIdentity({ ...config, direction: 'inbound' }, secret),
      jiraProofIdentity({ ...config, projects: [{ project_key: 'OPS', field_mapping: { sev: 'customfield_1' } }] }, secret),
      jiraProofIdentity({ ...config, delete_propagation: true }, secret),
    ];
    for (const variant of variants) {
      expect(jiraActivationProofValid(key, proof, 'https://example.atlassian.net', 'OPS', 'token-1', variant)).toBe(false);
    }
  });
});
