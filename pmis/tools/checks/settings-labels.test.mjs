import assert from 'node:assert/strict';
import test from 'node:test';
import { labelProblems } from './settings-labels.mjs';

test('label gaps cover ar, en-is-key, schema and enum labels (SET-20)', () => {
  assert.deepEqual(labelProblems([{ key: 'a.b', label_ar: 'إعداد', label_en: 'Setting' }]), []);
  assert.equal(labelProblems([{ key: 'a.b', label_ar: 'Setting', label_en: 'a.b' }]).length, 2);
  assert.equal(labelProblems([{ key: 'a.b', label_ar: 'إعداد', label_en: 'S',
    schema: { x: { label_en: 'X' } }, enum_options: [{ label_ar: 'خيار' }] }]).length, 2);
});
