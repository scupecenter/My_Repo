import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mobileMailLabel, mobileMailProviders, mobileMailRows } from './mail.js';
describe('mobile mail', () => {
  it('labels gmail ar/en', () => {
    const rows = mobileMailProviders({ providers: [{ key: 'gmail', label_en: 'Gmail API', label_ar: 'جيميل', operations: ['watch', 'history'] }] });
    assert.equal(mobileMailLabel(rows[0]!, 'ar'), 'جيميل');
    assert.deepEqual(mobileMailProviders(null), []);
    assert.deepEqual(
      mobileMailRows({ providers: [{ key: 'gmail', label_en: 'Gmail API', label_ar: 'جيميل', operations: ['watch', 'history', 'push'] }] }, 'en'),
      [{ key: 'gmail', label: 'Gmail API', operations: ['watch', 'history', 'push'] }]);
  });
});
