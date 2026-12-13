import { describe, expect, it } from 'vitest';
import {
  AI_GOVERNANCE_DEFAULTS, evalGate, feedbackSummary, knowledgeRefusal, modelMatches,
  normalizeGovernance, registryRefusal, routingOrder, traceFor, usageAnalytics,
} from '../src/ai/ai-governance';

describe('AI governance (9937, off by default)', () => {
  it('defaults are all off and normalize merges partial stored objects', () => {
    const g = normalizeGovernance(undefined);
    expect(g).toEqual(AI_GOVERNANCE_DEFAULTS);
    expect(Object.values(g).every((s) => s.enabled === false)).toBe(true);
    expect(normalizeGovernance({ routing: { enabled: true } }).routing.strategy).toBe('configured');
  });
  it('registry: blocked wins, approved wildcard, inert while off', () => {
    const g = normalizeGovernance({ registry: { enabled: true, require_approved: true, approved_models: ['llama*'], blocked_models: ['llama-bad'] } });
    expect(modelMatches('llama*', 'Llama3')).toBe(true);
    expect(registryRefusal(g, 'llama3')).toBeNull();
    expect(registryRefusal(g, 'llama-bad')).toContain('blocked');
    expect(registryRefusal(g, 'gpt-x')).toContain('not approved');
    expect(registryRefusal(normalizeGovernance(undefined), 'anything')).toBeNull();
  });
  it('routing: legacy order while off, strategy + chain + cap while on', () => {
    expect(routingOrder(normalizeGovernance(undefined), 'external', true)).toEqual(['external', 'local']);
    expect(routingOrder(normalizeGovernance(undefined), 'local', false)).toEqual(['local']);
    const g = normalizeGovernance({ routing: { enabled: true, strategy: 'local_first', fallback_chain: ['external', 'local'], max_attempts: 2 } });
    expect(routingOrder(g, 'external', false)).toEqual(['local', 'external']);
    const one = normalizeGovernance({ routing: { enabled: true, strategy: 'external_first', fallback_chain: ['local'], max_attempts: 1 } });
    expect(routingOrder(one, 'local', true)).toEqual(['external']);
  });
  it('trace carries prompt/agent versions and a prompt hash only while observability is on', () => {
    expect(traceFor(normalizeGovernance(undefined), 'p', 'k')).toBeNull();
    const g = normalizeGovernance({ observability: { enabled: true, sample_rate: 1, include_prompt_hash: true }, versioning: { enabled: true, prompt_version: 'p2', agent_version: 'a1' } });
    const t = traceFor(g, 'hello', 'k');
    expect(t?.prompt_version).toBe('p2'); expect(t?.agent_version).toBe('a1');
    expect(t?.prompt_hash).toHaveLength(64); expect(t?.trace_id).toBeTruthy();
    const none = normalizeGovernance({ observability: { enabled: true, sample_rate: 0, include_prompt_hash: false } });
    expect(traceFor(none, 'hello', 'k')).toBeNull();
  });
  it('knowledge governance, eval gate, analytics and feedback summary', () => {
    const g = normalizeGovernance({ knowledge: { enabled: true, allowed_source_kinds: ['site'], blocked_source_kinds: [], require_sources: true }, evaluation: { enabled: true, min_pass_rate: 0.5, max_cases: 20, block_on_fail: false } });
    expect(knowledgeRefusal(g, [])).toContain('at least one source');
    expect(knowledgeRefusal(g, ['site'])).toBeNull();
    expect(knowledgeRefusal(g, ['company'])).toContain('allowlist');
    expect(evalGate(g, [{ pass: true }, { pass: false }])).toMatchObject({ total: 2, passed: 1, pass_rate: 0.5, gate: 'pass' });
    expect(evalGate(normalizeGovernance(undefined), [])).toMatchObject({ gate: 'disabled' });
    const a = usageAnalytics(normalizeGovernance({ analytics: { enabled: true, group_by: 'model' } }), [
      { model: 'm1', status: 'ok', request_bytes: 10, response_bytes: 5 },
      { model: 'm1', status: 'error', request_bytes: 3, response_bytes: 0 },
      { model: 'm2', status: 'ok', request_bytes: 1, response_bytes: 1 },
    ]);
    expect(a.total).toBe(3); expect(a.buckets[0]).toMatchObject({ key: 'm1', calls: 2, ok: 1, errors: 1, success_rate: 0.5 });
    expect(feedbackSummary(normalizeGovernance({ feedback: { enabled: true, require_reason_for_negative: true, min_rating_count: 3 } }), [{ rating: 'up' }]))
      .toMatchObject({ total: 1, positive_rate: null, enough: false });
  });
});
