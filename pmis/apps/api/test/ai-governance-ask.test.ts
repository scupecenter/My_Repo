import { describe, expect, it } from 'vitest';
import { knowledgeRefusal, normalizeGovernance, registryRefusal, routingDecision, validateGovernance } from '../src/ai/ai-governance';
import { costBudget, normalizePlatform, platformGate } from '../src/ai/ai-platform';
import { estimateCallCost, hardCostRefusal, settledCallCost, worstCaseCallEstimate } from '../src/ai/ai-platform-context';
import { loadAiInterface } from '../src/ask/ai-interface';

/**
 * AI governance / Ask activation (99987): the hard durable cost cap, the enforced
 * source allowlist and approved-model registry, the restricted sensitivity
 * level, and ai.config.ask governing the /ask path through the one AiInterface.
 * Pure/unit level; the /ai/ask door behaviour is proven in ai-ask.test.ts.
 */
describe('hard daily cost cap (durable ledger arithmetic)', () => {
  it('refuses before the call when spend plus estimate passes the limit; 0 is unlimited', () => {
    expect(hardCostRefusal(9, 0.5, 10)).toBeNull();
    expect(hardCostRefusal(9.5, 0.5, 10)).toBeNull();
    expect(hardCostRefusal(9.6, 0.5, 10)).toContain('hard cap');
    expect(hardCostRefusal(999, 999, 0)).toBeNull();
    expect(estimateCallCost(4000, 4000, 2)).toBe(4);
  });

  it('fallback prices the worst case: request per attempt at the dearest reachable provider', () => {
    // local attempt (price 1) then external fallback (price 3): request sent twice
    expect(worstCaseCallEstimate(4000, 4000, [1, 3])).toBe(estimateCallCost(8000, 4000, 3));
    expect(worstCaseCallEstimate(4000, 4000, [3])).toBe(estimateCallCost(4000, 4000, 3));
    expect(worstCaseCallEstimate(4000, 4000, [])).toBe(0);
    // an unpriced reachable provider never lowers the estimate below the priced attempt
    expect(worstCaseCallEstimate(4000, 0, [2, 0])).toBe(estimateCallCost(8000, 0, 2));
  });

  it('settled cost prices every fallback attempt at its own price, never only the last', () => {
    // external attempt (price 3) fails, local fallback (price 1) answers: both requests count
    expect(settledCallCost(4000, 4000, [3, 1])).toBe(estimateCallCost(4000, 0, 3) + estimateCallCost(4000, 4000, 1));
    expect(settledCallCost(4000, 4000, [3, 1])).toBeGreaterThan(estimateCallCost(8000, 4000, 1));
    expect(settledCallCost(4000, 0, [3, 1])).toBe(estimateCallCost(4000, 0, 3) + estimateCallCost(4000, 0, 1));
    expect(settledCallCost(4000, 4000, [2])).toBe(estimateCallCost(4000, 4000, 2));
    expect(settledCallCost(4000, 4000, [])).toBe(0);
  });

  it('a configured cap binds even while the platform layer is off', () => {
    const p = normalizePlatform({ enabled: false, limits: { max_cost_per_day: 10, alert_at_pct: 80, estimated_cost_per_1k_tokens: 2 } });
    expect(costBudget(p, 10).state).toBe('soft_stop');
    expect(platformGate(p, { capability: 'ask', spent_today: 10 }).allowed).toBe(false);
    expect(platformGate(p, { capability: 'ask', spent_today: 5 }).allowed).toBe(true);
    const uncapped = normalizePlatform({ enabled: false, limits: { max_cost_per_day: 0 } });
    expect(platformGate(uncapped, { capability: 'ask', spent_today: 999 }).allowed).toBe(true);
  });
});

describe('enforced registry, source allowlist and sensitivity', () => {
  it('a blocked model and require_approved bind even with the registry switch off', () => {
    const g = normalizeGovernance({ registry: { enabled: false, require_approved: true, approved_models: ['good-*'], blocked_models: ['bad-*'], entries: [] } });
    expect(registryRefusal(g, 'good-1', 'external')).toBeNull();
    expect(registryRefusal(g, 'bad-1', 'external')).toContain('blocked');
    expect(registryRefusal(g, 'other', 'external')).toContain('not approved');
    expect(registryRefusal(normalizeGovernance(undefined), 'anything', 'external')).toBeNull();
  });

  it('require_approved without any approved model is refused at save validation', () => {
    const g = normalizeGovernance({ registry: { enabled: true, require_approved: true, approved_models: [], blocked_models: [], entries: [] } });
    expect(validateGovernance(g).join(' ')).toContain('require_approved');
  });

  it('the source allowlist/blocklist binds even with the knowledge switch off', () => {
    const g = normalizeGovernance({ knowledge: { enabled: false, allowed_source_kinds: ['company'], blocked_source_kinds: ['document'] } });
    expect(knowledgeRefusal(g, ['company'])).toBeNull();
    expect(knowledgeRefusal(g, ['task'])).toContain('allowlist');
    const blocked = normalizeGovernance({ knowledge: { enabled: false, allowed_source_kinds: [], blocked_source_kinds: ['document'] } });
    expect(knowledgeRefusal(blocked, ['document'])).toContain('blocked');
    expect(knowledgeRefusal(normalizeGovernance(undefined), ['anything'])).toBeNull();
  });

  it('restricted work stays local whatever the routing switches say', () => {
    const off = normalizeGovernance(undefined);
    expect(routingDecision(off, { configured: 'external', legacyFallback: true, feature: 'ask', language: 'en', sensitivity: 'restricted' }).order).toEqual(['local']);
    const on = normalizeGovernance({ routing: { enabled: true, strategy: 'external_first', fallback_chain: ['external'], max_attempts: 2, sensitive_local_only: false, rules: [] } });
    expect(routingDecision(on, { configured: 'external', legacyFallback: false, feature: 'ask', language: 'en', sensitivity: 'restricted' }).order).toEqual(['local']);
    // sensitive still follows the admin switch while routing is on
    expect(routingDecision(on, { configured: 'external', legacyFallback: false, feature: 'ask', language: 'en', sensitivity: 'sensitive' }).order).toContain('external');
  });
});

describe('ai.config.ask governs /ask through the one AiInterface', () => {
  it('askSettings reads the live AI tuning and ask rides the ask feature with source kinds', async () => {
    const calls: unknown[][] = [];
    const fakeAi = {
      askSettings: async () => ({ max_records: 7, max_answer_chars: 1234, allow_unanchored: false, scope_kinds: ['company'], temperature: 0.7, system_prompt_extra: 'Be brief.' }),
      runFeature: async (...args: unknown[]) => { calls.push(args); return { id: 'c1', text: 'ok' }; },
    };
    const iface = await loadAiInterface({ get: () => fakeAi }, async () => ({ records: [], max_records: 7 }));
    expect(iface).not.toBeNull();
    await expect(iface!.askSettings()).resolves.toEqual({
      max_records: 7, max_answer_chars: 1234, allow_unanchored: false,
      scope_kinds: ['company'], temperature: 0.7, system_prompt_extra: 'Be brief.',
    });
    await iface!.runFeature('ask', 'prompt', [3], ['company', 'company', 'task']);
    expect(calls[0]![0]).toBe('ask');
    expect(calls[0]![3]).toEqual(['company', 'task']);
    expect(calls[0]![4]).toEqual({ cited_values: [3], portfolio_id: null });
  });

  it('askSettings fails closed when the settings read fails or is absent', async () => {
    const reader = async () => ({ records: [], max_records: 0 });
    const failing = await loadAiInterface(
      { get: () => ({ askSettings: async () => { throw new Error('settings store down'); },
        runFeature: async () => ({ id: 'c2', text: 'ok' }) }) }, reader);
    await expect(failing!.askSettings()).resolves.toMatchObject(
      { max_records: 0, allow_unanchored: false, scope_kinds: [] });
    const absent = await loadAiInterface(
      { get: () => ({ runFeature: async () => ({ id: 'c3', text: 'ok' }) }) }, reader);
    await expect(absent!.askSettings()).resolves.toMatchObject(
      { max_records: 0, allow_unanchored: false });
    const partial = await loadAiInterface(
      { get: () => ({ askSettings: async () => ({ max_records: 3 }),
        runFeature: async () => ({ id: 'c4', text: 'ok' }) }) }, reader);
    await expect(partial!.askSettings()).resolves.toMatchObject(
      { max_records: 3, allow_unanchored: false });
  });
});

describe('ARCH46-32 governance on by default', () => {
  it('defaults every governance section on, coherently, and validates', () => {
    const g = normalizeGovernance(undefined);
    expect(g.evaluation.enabled).toBe(true);
    expect(g.evaluation.block_on_fail).toBe(false); // blocking is an admin switch once golden sets exist
    expect(g.evaluation.gate_on_change).toBe(true);
    expect(g.routing.fallback_chain).toEqual([]); // empty chain: the legacy fallback switch appends the other provider
    expect(g.registry.enabled).toBe(true);
    expect(g.versioning.enabled).toBe(true);
    expect(g.analytics.enabled).toBe(true);
    expect(g.feedback.enabled).toBe(true);
    expect(g.observability.enabled).toBe(true);
    expect(g.knowledge.enabled).toBe(true);
    expect(g.knowledge.require_sources).toBe(false); // sourceless features stay legitimate; requiring sources is an admin switch
    expect(g.routing.enabled).toBe(true);
    expect(g.routing.sensitive_local_only).toBe(true);
    expect(g.capabilities.enabled).toBe(true);
    expect(g.capabilities.enforced).toBe(true);
    for (const sw of Object.values(g.capabilities.switches)) {
      expect(sw.enabled).toBe(true);
      expect(sw.approval).toBe('human');
      expect(sw.allow_auto_publish).toBe(false);
      expect(sw.allow_delete).toBe(false);
      expect(sw.allow_financial_approval).toBe(false);
    }
    expect(g.automation.enabled).toBe(true);
    expect(g.automation.mode).toBe('simulate');
    expect(g.automation.idempotency_required).toBe(true);
    expect(validateGovernance(g)).toEqual([]);
  });

  it('a section an admin explicitly saved off stays off', () => {
    const g = normalizeGovernance({ analytics: { enabled: false } });
    expect(g.analytics.enabled).toBe(false);
    expect(g.registry.enabled).toBe(true);
  });
});
