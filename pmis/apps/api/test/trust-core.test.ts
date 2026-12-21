import { describe, expect, it } from 'vitest';
import {
  GENESIS_HASH, KEY_PURPOSES, KEY_PURPOSE_STATUSES, TRUST_EVENTS, entryHash, evaluateGate, resolvePolicy, rotatePurpose,
  verifyChain, verifyFrozenCopy, type EvidenceEntry, type TrustPolicy,
} from '../src/signoff/trust';

/**
 * Trust core acceptance (migration 12316, items 1,2,3,5,9,18,23 + steering 10). Every recorded negative:
 * expired exception never passes, override never flips invalid/terminal evidence, assurance-0 mark opens no
 * mandatory gate, one changed character fails frozen-copy verification, tampered evidence export breaks the
 * chain, rotating one key purpose touches no other, trust events are catalogued once with mandatory kinds.
 */
const NOW = new Date('2026-12-17T12:00:00Z');
let seq = 0;
const pol = (p: Partial<TrustPolicy>): TrustPolicy => ({
  id: `p${++seq}`, enabled: true, requirement: 'mandatory', assurance: 2, allow_exception: true,
  allow_override: true, exception_max_days: 30, second_approver_required: true, settings: {}, seq,
  entity_key: null, project_key: null, doc_type_code: null, role_code: null, ...p,
});
const active = { state: 'active' as const, assurance: 1 as const, frozen_sha256: 'a'.repeat(64), current_sha256: 'a'.repeat(64), expires_at: null };

describe('trust core', () => {
  it('item 2: scoped policy wins by specificity, source visible, mandatory assurance differs per project', () => {
    const r = resolvePolicy([pol({ project_key: 'P1', assurance: 2 }), pol({ project_key: 'P2', requirement: 'optional', assurance: 1 })], { project_key: 'P1' });
    expect(r.source).toBe('project');
    expect(evaluateGate(r, active, null, NOW).satisfied).toBe(false);
    const e = resolvePolicy([pol({ entity_key: 'E1', assurance: 3 }), pol({ project_key: 'P1', assurance: 1 })], { entity_key: 'E1', project_key: 'P1' });
    expect(e.source).toBe('entity');
  });

  it('item 2 negatives: expired exception never passes; override never flips terminal/tampered evidence', () => {
    const r = resolvePolicy([pol({ assurance: 2 })], {});
    const expired = { kind: 'exception' as const, reason: 'urgent', requested_by: 'u1', second_approver_id: 'u2', expires_at: '2026-12-01T00:00:00Z', status: 'active' as const, second_approved_at: '2026-11-30T00:00:00Z' };
    expect(evaluateGate(r, active, expired, NOW).reason).toBe('exception_expired');
    const override = { kind: 'override' as const, reason: 'board', requested_by: 'u1', second_approver_id: 'u2', expires_at: '2027-01-01T00:00:00Z', status: 'active' as const, second_approved_at: '2026-12-17T00:00:00Z' };
    for (const state of ['revoked', 'void', 'superseded', 'expired', 'tampered'] as const) {
      expect(evaluateGate(r, { ...active, state, assurance: 3 }, override, NOW).satisfied).toBe(false);
    }
  });

  it('item 2: a pending or unapproved exception counts for nothing; activation off fails mandatory closed', () => {
    const r = resolvePolicy([pol({ assurance: 2 })], {});
    const pending = { kind: 'exception' as const, reason: 'urgent', requested_by: 'u1', second_approver_id: 'u2', expires_at: '2027-01-01T00:00:00Z', status: 'pending' as const, second_approved_at: null };
    expect(evaluateGate(r, active, pending, NOW)).toMatchObject({ satisfied: false, reason: 'exception_pending' });
    const phantom = { ...pending, status: 'active' as const };
    expect(evaluateGate(r, active, phantom, NOW).satisfied).toBe(false); // named approver never approved
    const approved = { ...phantom, second_approved_at: '2026-12-17T00:00:00Z' };
    expect(evaluateGate(r, active, approved, NOW)).toMatchObject({ satisfied: true, via: 'exception', visible_exception: true });
    expect(evaluateGate(r, { ...active, assurance: 3 }, null, NOW, true, false)).toMatchObject({ satisfied: false, reason: 'trust_not_activated' });
    const opt = resolvePolicy([pol({ requirement: 'optional', assurance: 1 })], {});
    expect(evaluateGate(opt, active, null, NOW, true, false).satisfied).toBe(true);
  });

  it('item 2: role-scoped policy matches any role the actor holds', () => {
    const r = resolvePolicy([pol({ role_code: 'pmo_lead', assurance: 3 }), pol({ assurance: 1 })], { role_codes: ['engineer', 'pmo_lead'] });
    expect(r.source).toBe('role');
    expect(r.policy.assurance).toBe(3);
  });

  it('item 9: assurance-0 mark opens no mandatory gate; replaced file inherits nothing', () => {
    const r = resolvePolicy([pol({ assurance: 1 })], {});
    expect(evaluateGate(r, { state: 'marked_only', assurance: 0, frozen_sha256: null, current_sha256: null, expires_at: null }, null, NOW).satisfied).toBe(false);
    expect(evaluateGate(r, { ...active, current_sha256: 'b'.repeat(64) }, null, NOW).reason).toBe('evidence_tampered');
  });

  it('item 3: one changed character in the frozen copy fails independent SHA-256 verification', () => {
    const frozen = Buffer.from('%PDF-frozen');
    const { sha256 } = verifyFrozenCopy(frozen, '');
    expect(verifyFrozenCopy(frozen, sha256).ok).toBe(true);
    const t = Buffer.from(frozen); t[5] = t[5]! ^ 1;
    expect(verifyFrozenCopy(t, sha256).ok).toBe(false);
  });

  it('items 5+18: linked signed/superseded/re-requested chain verifies; tampered export breaks at that entry', () => {
    const entry = (n: number, prev: string, ev: string): EvidenceEntry => {
      const b = { seq: n, event_type: ev, subject: 'file:doc-1', actor_id: 'u1', source_sha256: 'a'.repeat(64), copy_sha256: null, payload: { level: 1 }, prev_hash: prev };
      return { ...b, entry_hash: entryHash(b) };
    };
    const e1 = entry(1, GENESIS_HASH, 'signed'), e2 = entry(2, e1.entry_hash, 'superseded'), e3 = entry(3, e2.entry_hash, 're_requested');
    expect(verifyChain([e1, e2, e3])).toEqual({ ok: true, broken_seq: null });
    expect(verifyChain([e1, { ...e2, payload: { level: 2 } }, e3])).toEqual({ ok: false, broken_seq: 2 });
  });

  it('item 1: key purposes separated; rotating one touches no other', () => {
    const rot = rotatePurpose(KEY_PURPOSES, 'update_signing');
    expect(rot.find((p) => p.purpose === 'licence')!.status).toBe('active');
    expect(rot.filter((p) => p.status === 'rotating')).toHaveLength(1);
    expect(KEY_PURPOSE_STATUSES).toEqual(['active', 'rotating', 'retired', 'compromised']);
    for (const p of KEY_PURPOSES) expect(KEY_PURPOSE_STATUSES).toContain(p.status);
  });

  it('card 19: chain anchoring is catalogued once, non-mandatory, and anchors verify in-chain', () => {
    const anchors = TRUST_EVENTS.filter((e) => e.event_type === 'chain_anchored');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.mandatory).toBe(false);
    const entry = (n: number, prev: string, ev: string, payload: Record<string, unknown>): EvidenceEntry => {
      const b = { seq: n, event_type: ev, subject: 'file:doc-1', actor_id: 'u1', source_sha256: null, copy_sha256: null, payload, prev_hash: prev };
      return { ...b, entry_hash: entryHash(b) };
    };
    const e1 = entry(1, GENESIS_HASH, 'signed', { level: 1 });
    const anchor = entry(2, e1.entry_hash, 'chain_anchored', { anchored_head_hash: e1.entry_hash, checked: 1, anchor_period_days: 1, evidence_retention_days: 3650 });
    expect(verifyChain([e1, anchor])).toEqual({ ok: true, broken_seq: null });
    const forged = { ...anchor, payload: { anchored_head_hash: 'f'.repeat(64), checked: 1 } };
    expect(verifyChain([e1, forged])).toEqual({ ok: false, broken_seq: 2 });
  });

  it('item 23: trust event catalogue is fixed; revocation-class kinds are mandatory', () => {
    expect(TRUST_EVENTS.map((e) => e.notification_kind)).toContain('trust_revoked');
    expect(TRUST_EVENTS.find((e) => e.event_type === 'revoked')!.mandatory).toBe(true);
    expect(TRUST_EVENTS.find((e) => e.event_type === 'voided')!.mandatory).toBe(true);
    expect(new Set(TRUST_EVENTS.map((e) => e.notification_kind)).size).toBe(TRUST_EVENTS.length);
  });
});
