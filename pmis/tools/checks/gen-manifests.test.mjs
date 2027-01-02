import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bundleContract, contractManifest, i18nArea, i18nManifest, mergeI18n,
  parseContractArea, renderContractArea, splitContract, splitI18n,
} from './gen-manifests.mjs';

test('i18n split/merge round-trips by namespace area (ARC-20)', () => {
  const catalogue = { 'ask.title': 'Ask', 'ask.hint': 'Hint', 'trust.seal': 'Seal', app: 'App' };
  const areas = splitI18n(catalogue);
  assert.deepEqual([...areas.keys()].sort(), ['app', 'ask', 'trust']);
  assert.deepEqual(Object.keys(areas.get('ask')), ['ask.hint', 'ask.title']);
  assert.deepEqual(mergeI18n(areas), catalogue);
  assert.equal(i18nArea('plc15.scope_id'), 'plc15');
  assert.deepEqual(i18nManifest({ 'a.x': '1' }, { 'b.y': '2' }).only_ar, ['a.x']);
});

test('contract split/bundle round-trips byte for byte incl. blank lines (ARC-20)', () => {
  const yaml = 'openapi: 3.1.0\npaths:\n  /trust/seal:\n    get: {}\n\n  /health:\n    get: {}\ncomponents:\n  schemas: {}\n';
  const { head, tail, areas } = splitContract(yaml);
  assert.deepEqual([...areas.keys()].sort(), ['health', 'trust']);
  const reparsed = new Map([...areas].map(([area, blocks]) => [area, parseContractArea(renderContractArea(blocks))]));
  assert.equal(bundleContract(head, tail, reparsed), yaml);
  const m = contractManifest(yaml);
  assert.equal(m.path_count, 2);
  assert.deepEqual(m.areas.map((a) => a.area), ['health', 'trust']);
});

test('contract bundle refuses a path without an order comment (ARC-20)', () => {
  const areas = new Map([['health', parseContractArea('  /health:\n    get: {}\n')]]);
  assert.throws(() => bundleContract('paths:\n', 'components: {}\n', areas), /arc20-order/);
});
