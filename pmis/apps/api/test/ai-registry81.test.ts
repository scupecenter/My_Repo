import { describe, expect, it } from 'vitest';
import {
  AI81_DEFAULTS, AI81_EVENTS, AI_CAPABILITY_POSTURE, ai81Dedupe, candidateGate81,
  citationInstruction, citationMarkers, evalVerdict81, normalizeRegistry81,
  rollbackTarget, validateRegistry81, verifyAnswerCitations,
} from '../src/ai/ai-registry81.rules';
import { classifyProposal } from '../src/common/ai-hitl-policy';

/**
 * Item 81 acceptance (decision 551): AI registry + citations + eval layer.
 * Flag OFF by default; posture can_read/review/draft, never execute, HITL
 * mandatory; server-verified [record:id] citations with freshness + origin
 * links; uncited/fabricated answers rejected or flagged; eval thresholds,
 * candidate gate, regression + rollback advice; Outbox event names/dedupe.
 */
const on = normalizeRegistry81({ enabled: true });
const read = [
  { kind: 'task', id: '11111111-1111-1111-1111-111111111111', display: 'Task A', updated_at: '2026-12-20T00:00:00Z' },
  { kind: 'company', id: '22222222-2222-2222-2222-222222222222', display: 'Co B', updated_at: '2025-01-01T00:00:00Z' },
];
const now = new Date('2026-12-24T00:00:00Z');

describe('item 81 posture + settings (decision 551)', () => {
  it('ships OFF with can_read/review/draft true, can_execute false, HITL mandatory', () => {
    expect(AI81_DEFAULTS.enabled).toBe(false);
    expect(AI_CAPABILITY_POSTURE).toEqual({
      can_read: true, can_review: true, can_draft: true, can_execute: false, hitl_required: true,
    });
    expect(normalizeRegistry81(undefined).enabled).toBe(false);
    expect(normalizeRegistry81({ enabled: true, posture: { can_execute: true, hitl_required: false } }).posture)
      .toEqual(AI_CAPABILITY_POSTURE); // storage can never relax the posture
  });
  it('refuses a save that tries to enable execution or drop HITL', () => {
    expect(validateRegistry81({ posture: { can_execute: true } }).join()).toContain('can_execute');
    expect(validateRegistry81({ posture: { hitl_required: false } }).join()).toContain('HITL');
    expect(validateRegistry81({ enabled: true })).toEqual([]);
    expect(validateRegistry81({ citation_mode: 'ignore' }).join()).toContain('citation_mode');
  });
});

describe('item 81 server-verified citations', () => {
  it('verifies [record:id] markers against exactly the records read, with freshness + origin link', () => {
    const v = verifyAnswerCitations(on, 'Done 3 tasks [record:11111111-1111-1111-1111-111111111111].', read, now);
    expect(v).toMatchObject({ ok: true, action: 'deliver', reasons: [] });
    expect(v.citations[0]).toMatchObject({
      verified: true, fresh: true, kind: 'task',
      origin_href: '/entities/task/11111111-1111-1111-1111-111111111111/related',
      open_api: '/ai/records/task/11111111-1111-1111-1111-111111111111',
    });
    expect(citationInstruction()).toContain('[record:<id>]');
    expect(citationMarkers('a [record:x1] b [record:x1] [record:y2]')).toEqual(['x1', 'y2']);
  });
  it('rejects an uncited factual answer in reject mode, flags it in flag mode', () => {
    const ans = 'There are 42 open tasks.';
    expect(verifyAnswerCitations(on, ans, read, now))
      .toMatchObject({ ok: false, action: 'reject', reasons: ['uncited_answer'] });
    expect(verifyAnswerCitations(normalizeRegistry81({ enabled: true, citation_mode: 'flag' }), ans, read, now))
      .toMatchObject({ ok: false, action: 'deliver_flagged', reasons: ['uncited_answer'] });
  });
  it('a fabricated marker (id never read) is never verified', () => {
    const v = verifyAnswerCitations(on, 'See [record:99999999-9999-9999-9999-999999999999].', read, now);
    expect(v.citations[0]).toMatchObject({ verified: false, kind: null, origin_href: null });
    expect(v.action).toBe('reject');
    expect(v.reasons).toContain('fabricated_citation');
  });
  it('stale citations flag, and block when block_stale_citations is on', () => {
    const ans = 'Vendor [record:22222222-2222-2222-2222-222222222222] holds 5 contracts.';
    const v = verifyAnswerCitations(on, ans, read, now);
    expect(v.citations[0]).toMatchObject({ verified: true, fresh: false });
    expect(v).toMatchObject({ action: 'deliver_flagged', reasons: ['stale_citation'] });
    expect(verifyAnswerCitations(normalizeRegistry81({ enabled: true, block_stale_citations: true }), ans, read, now).action)
      .toBe('reject');
  });
  it('no records read + no numbers = plain wording, delivered', () => {
    expect(verifyAnswerCitations(on, 'I could not find that in the records you may see.', [], now).action)
      .toBe('deliver');
  });
});

describe('item 81 eval thresholds, candidate gate, regression + rollback', () => {
  const summary = (pass_rate: number, cats: [string, number][] = []) => ({
    total: 10, passed: Math.round(pass_rate * 10), pass_rate,
    by_category: cats.map(([category, pr]) => ({ category, total: 2, passed: pr * 2, pass_rate: pr })),
  });
  it('overall + per-category floors (citations/refusal/rls/masking at 1.0)', () => {
    expect(evalVerdict81(on, summary(0.95, [['citations', 1], ['arabic_telecom', 0.9]]), null).gate).toBe('pass');
    const bad = evalVerdict81(on, summary(0.95, [['citations', 0.5]]), null);
    expect(bad.gate).toBe('fail');
    expect(bad.failures.join()).toContain('citations');
    expect(evalVerdict81(on, summary(0.8), null).failures.join()).toContain('pass_rate');
  });
  it('regression vs the previous run recommends rollback to the approved prompt', () => {
    const v = evalVerdict81(on, summary(0.9), { pass_rate: 1 });
    expect(v).toMatchObject({ regressed: true, rollback_recommended: true });
    expect(v.regression).toMatchObject({ previous_pass_rate: 1, drop: 0.1 });
    expect(evalVerdict81(on, summary(0.97), { pass_rate: 1 }).regressed).toBe(false);
    expect(rollbackTarget([
      { version: 'v1', status: 'retired' }, { version: 'v2', status: 'approved' },
      { version: 'v3', status: 'active' },
    ])?.version).toBe('v2');
  });
  it('model/prompt/provider candidate gate: no run or failing run blocks activation', () => {
    expect(candidateGate81(on, null)).toContain('no recorded evaluation');
    expect(candidateGate81(on, { gate: 'fail', ...summary(0.5) })).toContain('did not pass');
    expect(candidateGate81(on, { gate: 'pass', ...summary(0.95, [['rls_leak', 0.5]]) })).toContain('rls_leak');
    expect(candidateGate81(on, { gate: 'pass', ...summary(0.95, [['rls_leak', 1]]) })).toBeNull();
    expect(candidateGate81(AI81_DEFAULTS, null)).toBeNull(); // flag OFF: inert
  });
});

describe('item 81 Outbox events', () => {
  it('the four event names and deterministic dedupe keys', () => {
    expect(Object.values(AI81_EVENTS)).toEqual([
      'ai.review_flagged', 'ai.action_proposed', 'ai.action_approved', 'ai.eval_regressed',
    ]);
    expect(ai81Dedupe(AI81_EVENTS.reviewFlagged, 'flag-1')).toBe('ai81:ai.review_flagged:flag-1');
    expect(ai81Dedupe(AI81_EVENTS.evalRegressed, 'run-1')).toBe(ai81Dedupe(AI81_EVENTS.evalRegressed, 'run-1'));
  });
});

describe('items 130-131 can_execute=false hard (decision 562)', () => {
  it('every proposal needs human approval, sensitive or not, any scope', () => {
    for (const scope of ['draft_records', 'comments', 'status_moves', 'documents']) {
      expect(classifyProposal(scope, { kind: 'record_create', register_key: 'sites', body: { name: 'x' } })
        .approvalRequired).toBe(true);
    }
    const plain = classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { name: 'x' } });
    expect(plain).toMatchObject({ sensitive: false, approvalRequired: true });
    const sensitive = classifyProposal('draft_records', { kind: 'record_create', register_key: 'invoices', body: { amount: 5 } });
    expect(sensitive.sensitive).toBe(true);
    expect(sensitive.approvalRequired).toBe(true);
  });
  it('posture cannot be flipped by stored settings', () => {
    expect(normalizeRegistry81({ enabled: true, posture: { can_execute: true } }).posture.can_execute).toBe(false);
    expect(AI_CAPABILITY_POSTURE.can_execute).toBe(false);
  });
});
