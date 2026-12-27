import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mobileJiraLabel, mobileJiraProviders } from './jira.js';
describe('mobile jira', () => {
  it('labels ar/en', () => {
    const rows = mobileJiraProviders({ providers: [{ key: 'jira', label_en: 'Jira', label_ar: 'جيرا', operations: ['sync'] }] });
    assert.equal(mobileJiraLabel(rows[0]!, 'ar'), 'جيرا');
    assert.deepEqual(mobileJiraProviders(null), []);
  });
});
