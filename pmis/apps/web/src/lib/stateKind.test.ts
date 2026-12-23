import { describe, expect, it } from 'vitest';
import {
  ALL_STATE_KINDS,
  KIND_ICON,
  KIND_TONE,
  PMO_KIND_TONE,
  normalizeKind,
  resolveKindTone,
  statesWithoutKind,
  suggestKind,
  textOn,
} from './stateKind';

describe('stateKind', () => {
  it('suggests a kind from the name', () => {
    expect(suggestKind('Approved')).toBe('done');
    expect(suggestKind('in_review')).toBe('waiting');
    expect(suggestKind('voided')).toBe('rejected');
    expect(suggestKind('overdue')).toBe('late');
    expect(suggestKind('entry')).toBe('lock');
    expect(suggestKind('in_approval')).toBe('open');
    expect(suggestKind('in_progress')).toBe('progress');
    expect(suggestKind('started')).toBe('progress');
    expect(suggestKind('Zeta')).toBeUndefined();
  });
  it('lists states with no kind', () => {
    expect(statesWithoutKind([{ key: 'a', kind: 'done' }, { key: 'b' }, { key: 'c', kind: null }])).toEqual(['b', 'c']);
  });
  it('has a tone per kind (8 base kinds, wait is gone)', () => {
    expect(Object.keys(KIND_TONE).sort()).toEqual([
      'done',
      'late',
      'lock',
      'neutral',
      'open',
      'progress',
      'rejected',
      'waiting',
    ]);
  });
  it('has a tone and an icon per PMO kind', () => {
    expect(Object.keys(PMO_KIND_TONE).sort()).toEqual([
      'pmo_at_risk',
      'pmo_gate_conditional',
      'pmo_gate_kill',
      'pmo_gate_pass',
      'pmo_late',
      'pmo_on_track',
      'pmo_risk_critical',
      'pmo_risk_high',
      'pmo_risk_low',
      'pmo_risk_medium',
    ]);
    for (const k of ALL_STATE_KINDS) expect(KIND_ICON[k]).toBeTruthy();
  });
  it('normalizes the old wait kind to waiting', () => {
    expect(normalizeKind('wait')).toBe('waiting');
    expect(normalizeKind(null)).toBe('neutral');
    expect(normalizeKind('bogus')).toBe('neutral');
  });
  it('applies a colour override, otherwise the shared tone', () => {
    expect(resolveKindTone('done', { done: '#123456' })).toEqual({
      className: '',
      style: { backgroundColor: '#123456', color: '#ffffff' },
    });
    expect(resolveKindTone('done', { done: null }).className).toBe(KIND_TONE.done);
    expect(resolveKindTone('pmo_gate_kill', {}).className).toBe(PMO_KIND_TONE.pmo_gate_kill);
  });
  it('picks readable ink for an override background', () => {
    expect(textOn('#ffffff')).toBe('#1a1a1a');
    expect(textOn('#000000')).toBe('#ffffff');
    expect(textOn('#157347')).toBe('#ffffff');
  });
});
