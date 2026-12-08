import { describe, expect, it, vi } from 'vitest';
import { UiAssetsController } from '../src/settings/ui-identity.controller';

describe('GET /ui/assets/:key headers', () => {
  it('serves an SVG logo with nosniff and a CSP sandbox', async () => {
    const svc = { getAsset: vi.fn(async () => ({ mime: 'image/svg+xml', bytes: Buffer.from('<svg/>'), version: 3 })) };
    const headers: Record<string, string> = {};
    const res = { setHeader: (n: string, v: string) => { headers[n] = v; }, end: vi.fn() };
    await new UiAssetsController(svc as never).get('logo', res as never);
    expect(headers['Content-Type']).toBe('image/svg+xml');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Content-Security-Policy']).toContain('sandbox');
    expect(headers['Cache-Control']).toBe('private, max-age=60');
    expect(res.end).toHaveBeenCalledOnce();
  });
});
