import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mobileMailRows } from './mail.js';
describe('mobile mail', () => {
  it('labels gmail ar/en', () => {
    const rows = mobileMailRows({ providers: [{ key: 'gmail', label_en: 'Gmail API', label_ar: 'جيميل', operations: ['watch', 'history'] }] }, 'ar');
    assert.equal(rows[0]!.label, 'جيميل');
    assert.deepEqual(mobileMailRows(null, 'en'), []);
    assert.deepEqual(
      mobileMailRows({ providers: [{ key: 'gmail', label_en: 'Gmail API', label_ar: 'جيميل', operations: ['watch', 'history', 'push'] }] }, 'en'),
      [{ key: 'gmail', label: 'Gmail API', operations: ['watch', 'history', 'push'] }]);
  });
});
