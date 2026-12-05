import { describe, expect, it } from 'vitest';
import { diffConfig } from './configDiff';

describe('diffConfig', () => {
  it('lists changed, added and removed leaves, nested keys with a dotted path', () => {
    expect(diffConfig({ a: 1, b: { c: 'x', d: 2 }, gone: true }, { a: 2, b: { c: 'x', e: 3 }, n: [1] })).toEqual([
      { path: 'a', kind: 'changed', from: '1', to: '2' },
      { path: 'b.d', kind: 'removed', from: '2', to: null },
      { path: 'b.e', kind: 'added', from: null, to: '3' },
      { path: 'gone', kind: 'removed', from: 'true', to: null },
      { path: 'n', kind: 'added', from: null, to: '[1]' },
    ]);
  });
  it('treats a missing before or after as all added or all removed, and equal values as no change', () => {
    expect(diffConfig(null, { on: true })).toEqual([{ path: 'on', kind: 'added', from: null, to: 'true' }]);
    expect(diffConfig({ on: true }, null)).toEqual([{ path: 'on', kind: 'removed', from: 'true', to: null }]);
    expect(diffConfig({ a: [1, 2] }, { a: [1, 2] })).toEqual([]);
  });
  it('cuts a long text', () => {
    const [l] = diffConfig({ t: 'a' }, { t: 'b'.repeat(300) });
    expect(l!.to!.length).toBeLessThanOrEqual(160);
  });
});
