import { describe, expect, it } from 'vitest';
import {
  assertBindingsComplete,
  GROUP_VALUE_BINDINGS,
  PMO_WHERE_USED,
  SETTING_IMPACTS,
} from '../src/settings/setting-impact';

/** C2-7: the source-binding contract — every tab bound, every impact bilingual, every PMO key covered. */
describe('C2-7 setting impact registry', () => {
  it('binds every settings tab to a live-value source', () => {
    const tabs = ['sla', 'workflow', 'registers', 'documents', 'data', 'mail', 'alerts', 'security', 'screens', 'access', 'identity'];
    assertBindingsComplete(tabs);
    expect(Object.keys(GROUP_VALUE_BINDINGS)).toHaveLength(tabs.length);
    for (const b of Object.values(GROUP_VALUE_BINDINGS)) {
      expect(b.source).toBeTruthy();
      expect(b.derives).toBeTruthy();
      expect(b.kind).toBeTruthy();
    }
  });

  it('gives every high-impact row bilingual text, an affected surface and an effective time', () => {
    const tabs = new Set(Object.keys(GROUP_VALUE_BINDINGS));
    for (const [key, row] of Object.entries(SETTING_IMPACTS)) {
      expect(key, 'impact key').toBeTruthy();
      expect(row.en).toBeTruthy();
      expect(row.ar).toBeTruthy();
      expect(row.affects_en).toBeTruthy();
      expect(row.affects_ar).toBeTruthy();
      expect(row.effective_en).toBeTruthy();
      expect(row.effective_ar).toBeTruthy();
      expect(tabs.has(row.section.split('/')[0]!), `impact ${key} lives in a known tab`).toBe(true);
    }
    // The high-impact rows first: policy, identity, limits, retention, expiry, reset, sign-in block.
    for (const key of ['alerts/policy', 'identity', 'security/limits', 'security/retention', 'alerts/expiry', 'data/reset', 'security/signinblock']) {
      expect(SETTING_IMPACTS[key], key).toBeDefined();
    }
  });

  it('covers every PMO setting with gates and a projects note', () => {
    for (const key of ['pmo.type', 'pmo.evm.warning_threshold', 'pmo.evm.critical_threshold', 'pmo.gate_policy']) {
      const entry = PMO_WHERE_USED[key];
      expect(entry, key).toBeDefined();
      expect(entry!.gates.length).toBeGreaterThan(0);
      for (const g of entry!.gates) {
        expect(g.key).toBeTruthy();
        expect(g.en).toBeTruthy();
        expect(g.ar).toBeTruthy();
      }
      expect(entry!.projects_note_en).toBeTruthy();
      expect(entry!.projects_note_ar).toBeTruthy();
    }
  });
});
