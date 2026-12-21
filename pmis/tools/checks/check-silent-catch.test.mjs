import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSilentCatches, compareBaseline, parseBaseline } from './check-silent-catch.mjs';

test('detects empty catch and comment-only catch', () => {
  assert.equal(findSilentCatches('try { f(); } catch {}').length, 1);
  assert.equal(findSilentCatches('try { f(); } catch (e) { /* ignore */ }').length, 1);
});
test('detects silent promise catch fallbacks', () => {
  assert.equal(findSilentCatches('p.catch(() => undefined);').length, 1);
  assert.equal(findSilentCatches('p.catch(() => null);').length, 1);
  assert.equal(findSilentCatches('p.catch(() => {});').length, 1);
});
test('detects catch returning a silent fallback value', () => {
  assert.equal(findSilentCatches('try { return JSON.parse(s); } catch { return null; }').length, 1);
});
test('ignores catch that logs, reports, or rethrows', () => {
  assert.equal(findSilentCatches('try { f(); } catch (e) { log.error(e); throw e; }').length, 0);
  assert.equal(findSilentCatches('p.catch((e) => reportStructuredError(e));').length, 0);
  assert.equal(findSilentCatches('try { f(); } catch { return fallbackWithAudit(); }').length, 0);
});
test('baseline comparison flags new and increased files only', () => {
  const base = parseBaseline('# header\nsrc/a.ts 2\nsrc/b.ts 1\n');
  assert.deepEqual(compareBaseline({ 'src/a.ts': 2, 'src/b.ts': 1 }, base), []);
  assert.equal(compareBaseline({ 'src/a.ts': 3 }, base).length, 1);
  assert.equal(compareBaseline({ 'src/new.ts': 1 }, base).length, 1);
  assert.deepEqual(compareBaseline({ 'src/a.ts': 1 }, base), []);
});
