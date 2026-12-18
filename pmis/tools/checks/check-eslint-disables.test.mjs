import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countDisables } from './check-eslint-disables.mjs';

test('counts disables per rule and flags missing justifications', () => {
  const text = [
    '// eslint-disable-next-line no-control-regex -- control characters are the point',
    'const a = /[\\x00-\\x1f]/;',
    'useEffect(() => {}, [x]); // eslint-disable-line react-hooks/exhaustive-deps',
    '/* eslint-disable react-hooks/set-state-in-effect -- one-shot external trigger */',
    'const clean = 1;',
  ].join('\n');
  const r = countDisables(text);
  assert.equal(r.counts['no-control-regex'], 1);
  assert.equal(r.counts['react-hooks/exhaustive-deps'], 1);
  assert.equal(r.counts['react-hooks/set-state-in-effect'], 1);
  assert.equal(r.unjustified, 1);
});

test('clean text counts nothing', () => {
  assert.deepEqual(countDisables('export const x = 1;\n'), { counts: {}, unjustified: 0 });
});

test('blanket and multi-rule disables are counted, never invisible', () => {
  const text = [
    '/* eslint-disable -- generated file, every rule off */',
    '// eslint-disable-next-line no-console, no-control-regex -- both are the point',
    'const clean = 1;',
  ].join('\n');
  const r = countDisables(text);
  assert.equal(r.counts['(all)'], 1);
  assert.equal(r.counts['no-console'], 1);
  assert.equal(r.counts['no-control-regex'], 1);
  assert.equal(r.unjustified, 0);
});
