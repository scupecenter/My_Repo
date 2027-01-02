import { describe, expect, it } from 'vitest';
import { QAL22_OPS, qal22Decide } from '../src/ai-qal22/qal22.dispatch';

const cfg = { appearanceMode: 'full', suggestionDensity: 4, maxSelection: 50, contextTtlSeconds: 300, channels: { web: true, connect: true, mobile: true, voice: true } };

describe('qal22 operations', () => {
  it('covers 22 items with typed fields, one operation each', () => {
    expect(QAL22_OPS).toHaveLength(22);
    expect(new Set(QAL22_OPS.map((o) => o.item)).size).toBe(22);
    for (const op of QAL22_OPS) expect(op.fields.length).toBeGreaterThan(0);
  });
  it('one layer, one contract, no per-centre copy', () => {
    const r = qal22Decide('layer', { centre: 'reports', channel: 'web' }, cfg, []);
    expect(r.decision).toBe('one-layer'); expect(r.perCentreCopy).toBe(false);
    expect(qal22Decide('component', { centre: 'connect', channel: 'mobile' }, cfg, []).businessLogicInComponent).toBe(false);
  });
  it('context envelope never grants a right and sensitive fields are rejected', () => {
    const r = qal22Decide('context', { centre: 'reports', screen: 'builder', entity: 'report', recordId: 'r1', language: 'ar', channel: 'web' }, cfg, []);
    expect(r.envelopeGrantsPermission).toBe(false);
    const lim = qal22Decide('limits', { selectionCount: 3, fields: 'site_id\npassword', ageSeconds: 10 }, cfg, []);
    expect(lim.decision).toBe('envelope-rejected-or-revalidate');
    expect(qal22Decide('limits', { selectionCount: 3, fields: 'site_id', ageSeconds: 10 }, cfg, []).decision).toBe('envelope-accepted');
  });
  it('inherited permissions only: button visibility grants nothing', () => {
    expect(qal22Decide('permission', { module: 'reports', action: 'edit' }, cfg, ['reports.edit']).decision).toBe('allowed-by-inherited-grant');
    const denied = qal22Decide('permission', { module: 'reports', action: 'edit' }, cfg, []);
    expect(denied.decision).toBe('rejected-server-side'); expect(denied.newPermissionCreated).toBe(false);
  });
  it('geometry: wide panel 360-560 saved, drawer, bottom sheet', () => {
    expect(qal22Decide('panel', { widthPx: 1440, savedWidthPx: 900 }, cfg, []).widthPx).toBe(560);
    expect(qal22Decide('panel', { widthPx: 900, savedWidthPx: 400 }, cfg, []).decision).toBe('drawer');
    expect(qal22Decide('panel', { widthPx: 390, savedWidthPx: 400 }, cfg, []).decision).toBe('bottom-sheet');
    expect(qal22Decide('header', { widthPx: 1440 }, cfg, []).decision).toBe('secondary-button-32px');
    expect(qal22Decide('header', { widthPx: 390 }, cfg, []).decision).toBe('icon-button-32x32');
  });
  it('single mobile entry, no per-row button, suggestion cap 4, IME-safe shortcut', () => {
    expect(qal22Decide('mobile', { hasBottomNavSlot: 'true', hasPrimaryFab: 'false' }, cfg, []).duplicateEntries).toBe(false);
    expect(() => qal22Decide('contextual', { place: 'row', verb: 'Ask', object: 'selected' }, cfg, [])).toThrow(/every row/);
    expect(() => qal22Decide('appearance', { mode: 'full', suggestionDensity: 9 }, cfg, [])).toThrow(/capped at 4/);
    expect(qal22Decide('shortcut', { shortcut: 'ctrl+shift+k', imeActive: 'true' }, cfg, []).decision).toBe('not-opened-during-ime');
    expect(qal22Decide('shortcut', { shortcut: 'ctrl+shift+k', imeActive: 'false' }, cfg, []).decision).toBe('opens');
  });
  it('visibility hierarchy and channel independence', () => {
    expect(qal22Decide('visibility', { centre: 'reports', screen: 'builder', recordType: 'report', channel: 'web', device: 'wide' }, cfg, []).decision).toBe('visible');
    const off = { ...cfg, channels: { web: false } };
    expect(qal22Decide('visibility', { centre: 'reports', screen: 'builder', recordType: 'report', channel: 'web', device: 'wide' }, off, []).decision).toBe('hidden');
    expect(qal22Decide('channel', { channel: 'voice', enabled: 'false', reason: 'off' }, cfg, []).voiceImpactfulActionsNeedTextConfirm).toBe(true);
  });
});
