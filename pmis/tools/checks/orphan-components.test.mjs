import assert from 'node:assert/strict';
import test from 'node:test';
import { findOrphans } from './orphan-components.mjs';

test('components used only by tests are orphans (PMO-19)', () => {
  const files = [
    { path: 'a/Used.tsx', test: false, text: 'export function Used() {}' },
    { path: 'a/Lonely.tsx', test: false, text: 'export function Lonely() {}' },
    { path: 'a/page.tsx', test: false, text: 'import { Used } from "./Used";' },
    { path: 'a/lonely.test.tsx', test: true, text: 'import { Lonely } from "./Lonely";' },
  ];
  assert.deepEqual(findOrphans(files), ['Lonely (Lonely.tsx)']);
});
