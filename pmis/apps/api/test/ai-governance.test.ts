import { describe, expect, it } from 'vitest';
import {
  AI_GOVERNANCE_DEFAULTS, activePrompt, candidateFingerprint, citationFreshness, detectLanguage,
  evalByCategory, evalGate, feedbackEvalCandidates, feedbackSummary, knowledgeRefusal, knowledgeStatus,
  modelMatches, normalizeGovernance, promptDiff, registryRefusal, routingDecision, routingOrder,
  traceFor, usageAnalytics, validateGovernance,
} from '../src/ai/ai-governance';

describe('AI governance (9937, on by default ARCH46-32)', () => {
  it('defaults are all on and normalize merges partial stored objects', () => {
    const g = normalizeGovernance(undefined);
    expect(g).toEqual(AI_GOVERNANCE_DEFAULTS);
    expect(Object.values(g).every((s) => s.enabled === true)).toBe(true);
    expect(normalizeGovernance({ analytics: { enabled: false } }).analytics.enabled).toBe(false); // an explicit admin off stays off
    expect(normalizeGovernance({ routing: { enabled: true } }).routing.strategy).toBe('configured');
  });
  it('registry: blocked wins, approved wildcard, no approval list means no refusal', () => {
    const g = normalizeGovernance({ registry: { enabled: true, require_approved: true, approved_models: ['llama*'], blocked_models: ['llama-bad'] } });
    expect(modelMatches('llama*', 'Llama3')).toBe(true);
    expect(registryRefusal(g, 'llama3')).toBeNull();
    expect(registryRefusal(g, 'llama-bad')).toContain('blocked');
    expect(registryRefusal(g, 'gpt-x')).toContain('not approved');
    expect(registryRefusal(normalizeGovernance(undefined), 'anything')).toBeNull();
  });
  it('routing: default-on keeps the configured-first fallback, strategy + chain + cap while on', () => {
    expect(routingOrder(normalizeGovernance(undefined), 'external', true)).toEqual(['external', 'local']);
    expect(routingOrder(normalizeGovernance(undefined), 'local', false)).toEqual(['local']);
    const g = normalizeGovernance({ routing: { enabled: true, strategy: 'local_first', fallback_chain: ['external', 'local'], max_attempts: 2 } });
    expect(routingOrder(g, 'external', false)).toEqual(['local', 'external']);
    const one = normalizeGovernance({ routing: { enabled: true, strategy: 'external_first', fallback_chain: ['local'], max_attempts: 1 } });
    expect(routingOrder(one, 'local', true)).toEqual(['external']);
  });
  it('trace carries prompt/agent versions and a prompt hash only while observability is on', () => {
    expect(traceFor(normalizeGovernance({ observability: { enabled: false } }), 'p', 'k')).toBeNull();
    expect(traceFor(normalizeGovernance(undefined), 'p', 'k')?.prompt_version).toBe('v1'); // observability on by default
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
  it('8403 evaluation: golden sets, borderline margin, categories, candidate fingerprint', () => {
    const g = normalizeGovernance({ evaluation: { enabled: true, min_pass_rate: 0.9, max_cases: 20, block_on_fail: true, gate_on_change: true, borderline_margin: 0.1, require_human_review: true, golden_sets: [{ id: 'ar-telecom', version: 'v2', category: 'arabic_telecom', cases: [{ id: 'c1', feature: 'ask', prompt: '؟', category: 'arabic_telecom', expect: { contains: ['موقع'] } }] }] } });
    expect(validateGovernance(g)).toEqual([]);
    expect(evalGate(g, [...Array(8).fill({ pass: true }), { pass: false }, { pass: false }]))
      .toMatchObject({ gate: 'fail', borderline: true, pass_rate: 0.8 });
    expect(evalGate(g, [{ pass: true }, { pass: false }])).toMatchObject({ gate: 'fail', borderline: false });
    expect(evalByCategory([{ pass: true, category: 'masking' }, { pass: false, category: 'masking' }, { pass: true, category: 'refusal' }]))
      .toEqual([{ category: 'masking', total: 2, passed: 1, pass_rate: 0.5 }, { category: 'refusal', total: 1, passed: 1, pass_rate: 1 }]);
    const fp = candidateFingerprint({ provider: 'local', local_model: 'm1', external_model: '', prompt_version: 'v1', agent_version: 'v1' });
    expect(fp).toHaveLength(64);
    expect(candidateFingerprint({ provider: 'local', local_model: 'm2', external_model: '', prompt_version: 'v1', agent_version: 'v1' })).not.toBe(fp);
  });
  it('8404 registry entries + prompt versioning: status gates, active prompt, diff, validation', () => {
    const entry = { provider: 'external', model: 'gpt-x', capabilities: ['chat'], context_tokens: 128000, input_cost_per_1k: 0.01, output_cost_per_1k: 0.03, currency: 'USD', data_residency: 'EU', expected_latency_ms: 900, status: 'approved' };
    const g = normalizeGovernance({
      registry: { enabled: true, require_approved: true, approved_models: [], blocked_models: [], entries: [entry, { ...entry, model: 'old-m', status: 'deprecated' }] },
      versioning: { enabled: true, prompt_version: 'v2', agent_version: 'a1', prompt_versions: [
        { version: 'v1', text: 'line one\nline two', status: 'retired', note: '' },
        { version: 'v2', text: 'line one\nline 2 changed', status: 'active', note: 'approved' }] },
    });
    expect(registryRefusal(g, 'gpt-x', 'external')).toBeNull();
    expect(registryRefusal(g, 'old-m', 'external')).toContain('deprecated');
    expect(registryRefusal(g, 'gpt-x', 'local')).toContain('not approved');
    expect(activePrompt(g)?.version).toBe('v2');
    expect(promptDiff('line one\nline two', 'line one\nline 2 changed'))
      .toEqual({ added: ['line 2 changed'], removed: ['line two'], unchanged: 1 });
    const bad = normalizeGovernance({ versioning: { enabled: true, prompt_version: 'v1', agent_version: 'a1', prompt_versions: [{ version: 'v2', text: '', status: 'active', note: '' }] } });
    expect(validateGovernance(bad).join(' ')).toContain('active prompt version');
  });
  it('8405 analytics: user grouping, tokens, cost, latency p95, alerts; correction candidates', () => {
    const g = normalizeGovernance({
      analytics: { enabled: true, group_by: 'user', alert_error_rate: 0.4, alert_daily_cost: 0.001, alert_latency_p95_ms: 100, alert_min_calls: 2 },
      registry: { enabled: true, require_approved: false, approved_models: [], blocked_models: [], entries: [{ provider: 'external', model: 'm1', capabilities: [], context_tokens: 0, input_cost_per_1k: 1, output_cost_per_1k: 2, currency: 'USD', data_residency: '', expected_latency_ms: 500, status: 'approved' }] },
    });
    const a = usageAnalytics(g, [
      { user_id: 'u1', provider: 'external', model: 'm1', status: 'ok', request_bytes: 4000, response_bytes: 2000, duration_ms: 200 },
      { user_id: 'u1', provider: 'external', model: 'm1', status: 'error', request_bytes: 400, response_bytes: 0, duration_ms: 300 },
    ]);
    expect(a.buckets[0]).toMatchObject({ key: 'u1', calls: 2, est_input_tokens: 1100, est_output_tokens: 500, p95_latency_ms: 300 });
    expect(a.est_cost).toBeCloseTo(2.1, 5);
    expect(a.alerts.map((x) => x.kind)).toEqual(['error_rate', 'daily_cost', 'latency_p95']);
    expect(feedbackEvalCandidates([{ call_id: '12345678-1234-1234-1234-123456789012', feature: 'ask', prompt_text: 'q', correction: 'the right answer' }]))
      .toEqual([{ id: 'feedback-12345678', feature: 'ask', prompt: 'q', category: 'custom', expect: { contains: ['the right answer'] } }]);
  });
  it('8406 knowledge: owner approval, expiry de-index, stale, conflict, citation freshness', () => {
    const now = new Date('2026-12-13T00:00:00Z');
    const src = (over: object) => ({ kind: 'site', owner: 'ops', status: 'approved', version: 'v1', review_due: '2027-01-01', expires_at: '', approved_by: 'admin', ...over });
    const g = normalizeGovernance({ knowledge: { enabled: true, allowed_source_kinds: [], blocked_source_kinds: [], require_sources: false, require_approved_source: true, block_stale: true, deindex_on_expiry: true, citation_freshness: true, stale_after_days: 90, sources: [src({})] } });
    expect(knowledgeRefusal(g, ['site'], now)).toBeNull();
    expect(knowledgeRefusal(g, ['company'], now)).toContain('no approved knowledge source');
    expect(citationFreshness(g, 'site', now)).toMatchObject({ source_version: 'v1', owner: 'ops', fresh: true });
    const expired = normalizeGovernance({ knowledge: { ...g.knowledge, sources: [src({ expires_at: '2026-01-01' })] } });
    expect(knowledgeStatus(expired, now).deindexed_kinds).toEqual(['site']);
    expect(knowledgeRefusal(expired, ['site'], now)).toContain('de-indexed');
    const stale = normalizeGovernance({ knowledge: { ...g.knowledge, sources: [src({ review_due: '2026-01-01' })] } });
    expect(knowledgeStatus(stale, now).sources[0]?.state).toBe('stale');
    expect(knowledgeRefusal(stale, ['site'], now)).toContain('stale');
    const conflict = normalizeGovernance({ knowledge: { ...g.knowledge, sources: [src({}), src({ version: 'v2', owner: 'noc' })] } });
    expect(knowledgeStatus(conflict, now).conflicts).toEqual([{ kind: 'site', versions: ['v1', 'v2'], owners: ['ops', 'noc'] }]);
  });
  it('8407 routing policy: rules by feature/language/sensitivity, budget demotion, sensitive local-only', () => {
    expect(detectLanguage('ما حالة الموقع؟')).toBe('ar');
    expect(detectLanguage('site status?')).toBe('en');
    const g = normalizeGovernance({
      routing: { enabled: true, strategy: 'configured', fallback_chain: [], max_attempts: 2, sensitive_local_only: true, rules: [
        { id: 'ar-ask', feature: 'ask', language: 'ar', sensitivity: 'any', prefer: 'external', fallback_chain: ['local'], max_cost_per_1k: 0, max_latency_ms: 0 },
        { id: 'cheap', feature: '*', language: 'any', sensitivity: 'any', prefer: 'external', fallback_chain: ['local'], max_cost_per_1k: 0.01, max_latency_ms: 0 }] },
      registry: { enabled: true, require_approved: false, approved_models: [], blocked_models: [], entries: [{ provider: 'external', model: 'm1', capabilities: [], context_tokens: 0, input_cost_per_1k: 0.05, output_cost_per_1k: 0.05, currency: 'USD', data_residency: '', expected_latency_ms: 500, status: 'approved' }] },
    });
    const ar = routingDecision(g, { configured: 'local', legacyFallback: false, feature: 'ask', language: 'ar', sensitivity: 'internal' });
    expect(ar).toMatchObject({ order: ['external', 'local'], rule_id: 'ar-ask' });
    const sensitive = routingDecision(g, { configured: 'external', legacyFallback: true, feature: 'ask', language: 'ar', sensitivity: 'sensitive' });
    expect(sensitive.order).toEqual(['local']);
    expect(sensitive.reason).toContain('sensitive: local only');
    const budget = routingDecision(g, { configured: 'external', legacyFallback: false, feature: 'summarize', language: 'en', sensitivity: 'internal', models: { external: 'm1' } });
    expect(budget.order).toEqual(['local', 'external']);
    expect(budget.reason).toContain('over budget');
    const off = routingDecision(normalizeGovernance(undefined), { configured: 'external', legacyFallback: true, feature: 'ask', language: 'ar', sensitivity: 'sensitive' });
    expect(off.order).toEqual(['local']); // sensitive stays local even with routing off (AI-01.04)
  });
});

describe('AI capability + automation policy (AI-04..AI-13, on by default ARCH46-32)', () => {
  it('capability gate refuses only while enforcement is on; automation never deletes or pays', async () => {
    const { automationDecision, capabilityRefusal, imageMagicOk } = await import('../src/ai/ai-governance');
    const off = normalizeGovernance({ capabilities: { enabled: false, enforced: false }, automation: { enabled: false } });
    expect(capabilityRefusal(off, 'draft_text')).toBeNull();
    expect(capabilityRefusal(normalizeGovernance(undefined), 'draft_text')).toBeNull(); // enforced, switch on, human approval
    const caps = normalizeGovernance({ capabilities: { enabled: true, enforced: true, switches: { writing: { enabled: true, approval: 'human', allow_auto_publish: false, allow_delete: false, allow_financial_approval: false } } } });
    expect(capabilityRefusal(caps, 'draft_text')).toBeNull();
    expect(capabilityRefusal(caps, 'data_quality')).toContain('capability qc is off');
    expect(automationDecision(off, 'delete').decision).toBe('deny');
    expect(automationDecision(off, 'financial').decision).toBe('deny');
    const auto = normalizeGovernance({ automation: { enabled: true, mode: 'auto_limited', max_actions_per_hour: 5, require_approval_high_impact: true, idempotency_required: true } });
    expect(automationDecision(auto, 'external_send').decision).toBe('approve');
    expect(automationDecision(auto, 'draft').decision).toBe('allow');
    // Decision 551: registry flags + HITL. Read/review/draft granted, execute never.
    const reg = normalizeGovernance(undefined);
    expect(capabilityRefusal(reg, 'nl_search')).toBeNull();
    expect(capabilityRefusal(reg, 'data_quality')).toBeNull();
    expect(capabilityRefusal(reg, 'draft_text', 'can_execute')).toContain('can_execute');
    const noDraft = normalizeGovernance({ capabilities: { enabled: true, enforced: true, switches: { writing: { enabled: true, approval: 'human', can_read: true, can_review: true, can_draft: false, can_execute: false, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false } } } });
    expect(capabilityRefusal(noDraft, 'draft_text')).toContain('can_draft');
    expect(automationDecision(auto, 'task_create').decision).toBe('approve'); // HITL: execution waits for a human
    const exec = normalizeGovernance({ capabilities: { enabled: true, enforced: true, switches: { writing: { enabled: true, approval: 'human', can_execute: true } } } });
    // Hard server policy: normalize drops a stored can_execute:true, and
    // validation still refuses it if it ever reaches a save un-normalized.
    expect(exec.capabilities.switches.writing.can_execute).toBe(false);
    exec.capabilities.switches.writing.can_execute = true;
    expect(validateGovernance(exec).join(' ')).toContain('can_execute is never granted');
    const sim = normalizeGovernance({ automation: { enabled: true, mode: 'simulate', max_actions_per_hour: 5, require_approval_high_impact: true, idempotency_required: true } });
    expect(automationDecision(sim, 'data_write').decision).toBe('simulate');
    expect(imageMagicOk('image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe(true);
    expect(imageMagicOk('image/png', new TextEncoder().encode('not an image!'))).toBe(false);
  });
  it('validation refuses auto-publish, delete and financial approval', () => {
    const bad = normalizeGovernance({ capabilities: { enabled: true, enforced: true, switches: { finance: { enabled: true, approval: 'human', allow_auto_publish: true, allow_delete: true, allow_financial_approval: true } } } });
    // Normalize forces all three off; validation refuses them un-normalized.
    expect(bad.capabilities.switches.finance.allow_auto_publish).toBe(false);
    expect(bad.capabilities.switches.finance.allow_delete).toBe(false);
    expect(bad.capabilities.switches.finance.allow_financial_approval).toBe(false);
    bad.capabilities.switches.finance.allow_auto_publish = true;
    bad.capabilities.switches.finance.allow_delete = true;
    bad.capabilities.switches.finance.allow_financial_approval = true;
    const errs = validateGovernance(bad).join(' ');
    expect(errs).toContain('auto-publish'); expect(errs).toContain('never deletes');
    expect(errs).toContain('never approves payments');
  });
  it('sensitive stays local even while routing is off', () => {
    const off = normalizeGovernance({ routing: { enabled: false } });
    expect(routingDecision(off, { configured: 'external', legacyFallback: true, feature: 'ask', language: 'ar', sensitivity: 'sensitive' }).order).toEqual(['local']);
    expect(routingDecision(off, { configured: 'external', legacyFallback: true, feature: 'ask', language: 'en', sensitivity: 'internal' }).order).toEqual(['external', 'local']);
  });
});
