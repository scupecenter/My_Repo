import { describe, expect, it } from 'vitest';
import { BUNDLE_ENTRIES, buildBundle, diffValues, parseBundle, pickValue } from './settingsBundle';

const entry = (key: string) => BUNDLE_ENTRIES.find((e) => e.key === key)!;

describe('settingsBundle catalogue', () => {
  it('has unique keys, settings paths and picked value keys', () => {
    const keys = BUNDLE_ENTRIES.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of BUNDLE_ENTRIES) {
      expect(e.get.startsWith('/settings/')).toBe(true);
      expect(e.put).toBe(e.get);
      expect(e.pick.length).toBeGreaterThan(0);
      expect(e.route.startsWith('/admin/settings/')).toBe(true);
    }
  });

  it('never touches a security setting', () => {
    for (const e of BUNDLE_ENTRIES) {
      expect(e.route).not.toContain('/admin/settings/security');
      for (const blocked of ['security-locks', 'download-locks', 'ops-limits', 'support-access', 'new-device-code', 'passkeys', 'log-retention', 'dlp', 'data-reset']) {
        expect(e.get).not.toContain(blocked);
      }
    }
  });
});

describe('pickValue', () => {
  it('keeps only the value keys of a settings document', () => {
    const doc = { enabled: true, working_days: 3, version: 7, can_edit: true, updated_by: { display_name: 'x' } };
    expect(pickValue(entry('idle-task-alert'), doc)).toEqual({ enabled: true, working_days: 3 });
  });
});

describe('buildBundle / parseBundle', () => {
  it('round-trips a bundle file', () => {
    const file = buildBundle({ 'training-mode': { on: true, text_en: 'a', text_ar: 'ب' } }, new Date('2026-11-29T10:00:00Z'));
    const parsed = parseBundle(JSON.stringify(file));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.file.settings['training-mode']).toEqual({ on: true, text_en: 'a', text_ar: 'ب' });
      expect(parsed.unknownKeys).toEqual([]);
    }
  });

  it('reports unknown setting keys and never carries them', () => {
    const parsed = parseBundle(JSON.stringify({ format: 'sham-settings-bundle', settings: { 'training-mode': { on: true }, 'ops-limits': { values: {} } } }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.unknownKeys).toEqual(['ops-limits']);
      expect(parsed.file.settings['ops-limits']).toBeUndefined();
    }
  });

  it('rejects text that is not JSON and JSON that is not a bundle', () => {
    expect(parseBundle('not json')).toEqual({ ok: false, error: 'not_json' });
    expect(parseBundle('{"hello":1}')).toEqual({ ok: false, error: 'not_bundle' });
  });
});

describe('diffValues', () => {
  it('lists only the changed value keys, compared as JSON', () => {
    const rows = diffValues('k', { a: 1, b: [1, 2], c: 'x' }, { a: 2, b: [1, 2], d: true });
    expect(rows).toEqual([
      { path: 'k.a', before: 1, after: 2 },
      { path: 'k.d', before: undefined, after: true },
    ]);
  });
});
