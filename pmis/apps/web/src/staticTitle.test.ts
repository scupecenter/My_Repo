import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The static fallback tab title (before the app hydrates and PageTitle takes over, see e2e/page-title.spec.ts)
// and the push notice title both start at the default product name; a rename in Settings > Identity applies at runtime.
describe('static shell title', () => {
  // The visible default is the Telecom ALM product name, never the internal identifier.
  it('index.html and the service worker use the default product name', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('<title>Telecom Asset Lifecycle Management (ALM) Platform</title>');
    expect(readFileSync('public/sw.js', 'utf8')).toContain("showNotification('Telecom Asset Lifecycle Management (ALM) Platform'");
  });
});
