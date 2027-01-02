import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mobileAiProviderLabel, mobileAiProviders } from './ai-providers.js';
describe('mobile ai providers', () => {
  it('labels bedrock/vertex in ar/en', () => {
    const rows = mobileAiProviders({ providers: [
      { key: 'bedrock', label_en: 'Amazon Bedrock', label_ar: 'أمازون بيدروك', operations: ['chat'] },
      { key: 'vertex', label_en: 'Google Vertex AI', label_ar: 'جوجل فيرتكس', operations: ['chat'] },
    ] });
    assert.equal(rows.length, 2);
    assert.equal(mobileAiProviderLabel(rows[0]!, 'ar'), 'أمازون بيدروك');
    assert.deepEqual(mobileAiProviders(null), []);
  });
});
