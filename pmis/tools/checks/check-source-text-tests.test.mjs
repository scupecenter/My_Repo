import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSourceTextAssertions, compareBaseline, parseBaseline } from './check-source-text-tests.mjs';

test('detects reading source text and asserting on it', () => {
  const src = "const s = readFileSync('src/x.ts','utf8'); expect(s).toContain('foo');";
  assert.equal(findSourceTextAssertions(src).length, 1);
});
test('detects includes() assertion on file text', () => {
  const src = "const s = fs.readFileSync(p,'utf8'); assert.ok(s.includes('bar'));";
  assert.equal(findSourceTextAssertions(src).length, 1);
});
test('ignores behaviour tests and fixture reads without source assertions', () => {
  assert.equal(findSourceTextAssertions("expect(add(1,2)).toBe(3);").length, 0);
  assert.equal(findSourceTextAssertions("const f = readFileSync('fixtures/a.json','utf8'); expect(JSON.parse(f).x).toBe(1);").length, 0);
});
test('baseline comparison flags new and increased files only', () => {
  const base = parseBaseline('test/a.test.ts 2\n');
  assert.deepEqual(compareBaseline({ 'test/a.test.ts': 2 }, base), []);
  assert.equal(compareBaseline({ 'test/a.test.ts': 3 }, base).length, 1);
  assert.equal(compareBaseline({ 'test/new.test.ts': 1 }, base).length, 1);
});
