import { describe, expect, it } from 'vitest';
import {
  KEY_PURPOSES, TRUST_EVENT_CATALOG, appendEvidence, assessUploaderMark, assuranceGate, deliverOnce,
  mayApproveOn, resolveAssurancePolicy, rotateKeyPurpose, sha256Hex, signoffState, steeringDigitallySigned,
  verifyEvidenceChain, verifyFrozenCopy, type EvidenceEntry, type TrustException,
} from '../src/signoff/trust-core';

/**
 * Trust core acceptance (migration 12453, items 1,2,3,5,9,18,23 + steering 10): scoped assurance policy with a
 * visible source and expiring exceptions, honest assurance-0 marks, frozen-copy SHA-256 verification, lifecycle
 * without erasure, hash-chained evidence, separated key purposes, once-only trust events, and the steering
 * digitally-signed display rule. Every recorded negative is asserted here.
 */
const now = new Date('2026-12-17T20:00:00Z');
const policy = (assurance: 0 | 1 | 2 | 3, requirement: 'mandatory' | 'optional' = 'mandatory') =>
  resolveAssurancePolicy([{ scopeKind: 'project', scopeKey: 'p1', assurance, requirement, enabled: true }], { project: 'p1' });
const exception = (expiresAt: Date): TrustException => ({
  id: 'ex1', scopeKind: 'project', scopeKey: 'p1', maxAssuranceWaivedTo: 1,
  reason: 'provider outage', grantedBy: 'a', secondApprover: 'b', expiresAt, visible: true,
});

describe('trust core', () => {
  it('item 2: scoped policy wins by specificity and shows its source; mandatory assurance differs per project', () => {
    const rows = [
      { scopeKind: 'global' as const, scopeKey: '*', assurance: 1 as const, requirement: 'mandatory' as const, enabled: true },
      { scopeKind: 'project' as const, scopeKey: 'p1', assurance: 2 as const, requirement: 'mandatory' as const, enabled: true },
      { scopeKind: 'project' as const, scopeKey: 'p2', assurance: 1 as const, requirement: 'optional' as const, enabled: true },
    ];
    expect(resolveAssurancePolicy(rows, { project: 'p1' })).toMatchObject({ assurance: 2, source: 'project:p1' });
    expect(resolveAssurancePolicy(rows, { project: 'p2' })).toMatchObject({ assurance: 1, requirement: 'optional', source: 'project:p2' });
    expect(resolveAssurancePolicy(rows, {})).toMatchObject({ assurance: 1, source: 'global:*' });
  });

  it('item 2 negatives: expired exception never passes; override never flips invalid evidence', () => {
    const expired = exception(new Date('2026-12-17T19:00:00Z'));
    expect(assuranceGate({ policy: policy(2), presentedAssurance: 1, evidenceValid: true, exception: expired, ctx: { project: 'p1' }, now }).allowed).toBe(false);
    const live = exception(new Date('2026-12-18T20:00:00Z'));
    expect(assuranceGate({ policy: policy(2), presentedAssurance: 1, evidenceValid: true, exception: live, ctx: { project: 'p1' }, now })).toMatchObject({ allowed: true, via: 'exception' });
    expect(assuranceGate({ policy: policy(2), presentedAssurance: 2, evidenceValid: false, override: { by: 'x', reason: 'urgent', stepUpFresh: true, visible: true }, ctx: { project: 'p1' }, now }).allowed).toBe(false);
    expect(assuranceGate({ policy: policy(2), presentedAssurance: 1, evidenceValid: true, override: { by: 'x', reason: 'urgent', stepUpFresh: true, visible: true }, ctx: { project: 'p1' }, now })).toMatchObject({ allowed: true, via: 'override' });
  });

  it('item 9: a 0555 mark is assurance 0, opens no mandatory gate, and a replaced file inherits nothing', () => {
    const mark = assessUploaderMark({ signed: true, stamped: true, fileId: 'f1' }, 'f1');
    expect(mark).toMatchObject({ assurance: 0, opensMandatoryGate: false, inheritsVerification: false });
    expect(assuranceGate({ policy: policy(1), presentedAssurance: 0, evidenceValid: true, ctx: { project: 'p1' }, now }).allowed).toBe(false);
    expect(assessUploaderMark({ signed: true, stamped: true, fileId: 'f1' }, 'f2').appliesToCurrentFile).toBe(false);
  });

  it('item 3: one changed character in the frozen copy fails independent SHA-256 verification', () => {
    const frozen = Buffer.from('%PDF-1.7 frozen evidence');
    const hash = sha256Hex(frozen);
    expect(verifyFrozenCopy(hash, frozen).valid).toBe(true);
    const tampered = Buffer.from(frozen); tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    expect(verifyFrozenCopy(hash, tampered).valid).toBe(false);
  });

  it('item 5: revoke/void/supersede/expire end later approval without erasing the sign row', () => {
    for (const event of ['revoke', 'void', 'supersede', 'expire'] as const) {
      const state = signoffState('s1', [{ event: 'sign' }, { event, targetId: 's1' }], now);
      expect(state).not.toBe('active');
      expect(mayApproveOn(state)).toBe(false);
    }
    expect(signoffState('s1', [{ event: 'sign' }], now)).toBe('active');
  });

  it('item 18: hash-chained evidence verifies, and tampering with an export breaks it at that entry', () => {
    let chain: EvidenceEntry[] = [];
    for (const kind of ['trust_signed', 'trust_revoked', 'trust_rerequested'] as const) {
      chain = [...chain, appendEvidence(chain, { eventKind: kind, docKind: 'file', docRef: 'd1', actorId: 'u1', assurance: 1, sourceSha256: 'a'.repeat(64), copySha256: 'b'.repeat(64), at: now.toISOString() })];
    }
    expect(verifyEvidenceChain(chain)).toEqual({ valid: true, brokenAtSeq: null });
    const exported = chain.map((e) => ({ ...e }));
    exported[1] = { ...exported[1]!, actorId: 'attacker' };
    expect(verifyEvidenceChain(exported)).toEqual({ valid: false, brokenAtSeq: 2 });
  });

  it('item 1: key purposes are separated; rotating one never touches another', () => {
    const rows = KEY_PURPOSES.map((k) => ({ purpose: k.purpose as string, status: 'active' }));
    const after = rotateKeyPurpose(rows, 'esign_envelope', 'rotated');
    expect(after.find((r) => r.purpose === 'esign_envelope')!.status).toBe('rotated');
    expect(after.filter((r) => r.purpose !== 'esign_envelope').every((r) => r.status === 'active')).toBe(true);
    expect(KEY_PURPOSES).toHaveLength(5);
  });

  it('item 23: three linked trust events reach each consumer exactly once; revocation events cannot be disabled', () => {
    const seen = new Set<string>(); const delivered: string[] = [];
    for (const kind of ['trust_signed', 'trust_revoked', 'trust_rerequested'] as const) {
      for (let i = 0; i < 2; i++) deliverOnce(seen, kind, 's1', 'u1', () => delivered.push(kind));
    }
    expect(delivered).toEqual(['trust_signed', 'trust_revoked', 'trust_rerequested']);
    expect(TRUST_EVENT_CATALOG.trust_revoked.canDisable).toBe(false);
    expect(TRUST_EVENT_CATALOG.trust_voided.canDisable).toBe(false);
  });

  it('steering 10: digitally signed only with valid verification, same fingerprint, assurance at floor, live state', () => {
    const base = { esignVerifyValid: true, frozenSha256: 'a'.repeat(64), presentedSha256: 'a'.repeat(64), assurance: 2 as const, floor: 2 as const, state: 'active' as const };
    expect(steeringDigitallySigned(base).digitallySigned).toBe(true);
    expect(steeringDigitallySigned({ ...base, presentedSha256: 'b'.repeat(64) }).digitallySigned).toBe(false);
    expect(steeringDigitallySigned({ ...base, state: 'void' }).digitallySigned).toBe(false);
    expect(steeringDigitallySigned({ ...base, assurance: 1 }).digitallySigned).toBe(false);
    expect(steeringDigitallySigned({ ...base, esignVerifyValid: false }).digitallySigned).toBe(false);
  });
});
