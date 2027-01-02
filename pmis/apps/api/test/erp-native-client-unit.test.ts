import { beforeEach, describe, expect, it, vi } from 'vitest';
import { erpNativeConfig } from '../src/common/erp-native-adapters';
import type { ErpItem } from '../src/common/erp-providers';
import {
  fetchNativeErpItems, probeNativeErp, pushNativeErpItems, pushNativeErpPayload,
} from '../src/integrations/erp-native-client';

/**
 * GAP-4682-UNCOVERED (native ERP clients): the SAP OData / Oracle Fusion HTTP
 * client runs for real — URL building, paging, CSRF session, ETag writes,
 * ItemId lookup, payload shaping and named failures — with only the pinned
 * HTTPS seam faked (resolve + request), exactly like the generic ERP suite.
 * No network, no database.
 */
interface Call { url: string; method: string; headers: Record<string, string>; body: string | undefined }
interface Answer { status: number; body?: string; headers?: Record<string, string | string[]> }

const pinned = vi.hoisted(() => ({
  calls: [] as Call[],
  resolveError: null as string | null,
  handler: null as null | ((call: Call) => Answer),
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    resolveWebhookUrl: async (raw: string) => (pinned.resolveError
      ? { error: pinned.resolveError }
      : { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }),
    requestPinnedHttpsBody: async (
      target: { url: URL },
      opts: { method: string; headers: Record<string, string>; body?: string },
    ) => {
      const call: Call = { url: target.url.toString(), method: opts.method, headers: opts.headers, body: opts.body };
      pinned.calls.push(call);
      if (!pinned.handler) throw new Error('no handler installed');
      const a = pinned.handler(call);
      return { status: a.status, body: Buffer.from(a.body ?? ''), headers: a.headers ?? {} };
    },
  };
});

const sap = erpNativeConfig({ sap_client: '100' }, 'sap');
const oracle = erpNativeConfig({ oracle_organization_code: 'ORG1' }, 'oracle');
const SAP_BASE = 'https://sap.example.test';
const ORA_BASE = 'https://oracle.example.test';
const AUTH = { authorization: 'Basic dGVzdA==' };
const item = (code: string, name = `Item ${code}`): ErpItem => ({
  item_code: code, name, unit: 'EA', quantity_on_hand: null, erp_updated_at: '2027-01-01T00:00:00.000Z',
});
const json = (v: unknown): Answer => ({ status: 200, body: JSON.stringify(v) });

beforeEach(() => {
  pinned.calls.length = 0;
  pinned.resolveError = null;
  pinned.handler = null;
});

describe('native ERP probe (GAP-4682-UNCOVERED)', () => {
  it('SAP probe reads $metadata as XML and classifies ok', async () => {
    pinned.handler = () => ({ status: 200, body: '<edmx/>' });
    const out = await probeNativeErp(sap, SAP_BASE, AUTH);
    expect(out).toMatchObject({ ok: true, status: 'ok', http_status: 200, protocol: 'sap_odata_v2' });
    expect(pinned.calls).toHaveLength(1);
    expect(pinned.calls[0]!.url).toContain('/sap/opu/odata/sap/API_PRODUCT_SRV/$metadata');
    expect(pinned.calls[0]!.url).toContain('sap-client=100');
    expect(pinned.calls[0]!.headers.accept).toBe('application/xml');
    expect(pinned.calls[0]!.headers.authorization).toBe(AUTH.authorization);
  });

  it('Oracle probe reads one item page; 401 is auth_failed, 500 provider_error', async () => {
    pinned.handler = () => ({ status: 401, body: '{}' });
    await expect(probeNativeErp(oracle, ORA_BASE, AUTH))
      .resolves.toMatchObject({ ok: false, status: 'auth_failed', http_status: 401, protocol: 'oracle_fusion_rest' });
    expect(pinned.calls[0]!.url).toContain('/fscmRestApi/resources/11.13.18.05/itemsV2');
    expect(pinned.calls[0]!.url).toContain('limit=1');
    pinned.handler = () => ({ status: 500, body: '{}' });
    await expect(probeNativeErp(oracle, ORA_BASE, AUTH))
      .resolves.toMatchObject({ ok: false, status: 'provider_error', http_status: 500 });
  });

  it('unreachable (guard refusal, transport throw, non-https base) is never ok', async () => {
    pinned.resolveError = 'private address refused';
    await expect(probeNativeErp(sap, SAP_BASE, AUTH))
      .resolves.toMatchObject({ ok: false, status: 'unreachable', http_status: null });
    pinned.resolveError = null;
    pinned.handler = () => { throw new Error('socket reset'); };
    await expect(probeNativeErp(oracle, ORA_BASE, AUTH))
      .resolves.toMatchObject({ ok: false, status: 'unreachable', http_status: null });
    pinned.calls.length = 0;
    await expect(probeNativeErp(sap, 'http://sap.example.test', AUTH))
      .resolves.toMatchObject({ ok: false, status: 'unreachable', http_status: null });
    expect(pinned.calls).toHaveLength(0);
  });
});

describe('native ERP paged read (GAP-4682-UNCOVERED)', () => {
  it('SAP reads $top/$skip pages until a short page, delta filter included', async () => {
    const page = (from: number, n: number) => json({
      d: {
        results: Array.from({ length: n }, (_, i) => ({
          Product: `P${from + i}`, BaseUnit: 'EA',
          to_Description: { results: [{ Language: 'EN', ProductDescription: `Product ${from + i}` }] },
        })),
      },
    });
    pinned.handler = (call) => (call.url.includes('%24skip=100') || call.url.includes('$skip=100') ? page(100, 2) : page(0, 100));
    const delta = erpNativeConfig({ sync_mode: 'delta' }, 'sap');
    const out = await fetchNativeErpItems(delta, SAP_BASE, AUTH, 150, '2027-01-01T00:00:00Z');
    expect(out).toHaveLength(102);
    expect(out![0]).toMatchObject({ item_code: 'P0', name: 'Product 0', unit: 'EA' });
    expect(out![101]).toMatchObject({ item_code: 'P101' });
    expect(pinned.calls).toHaveLength(2);
    expect(decodeURIComponent(pinned.calls[0]!.url).replace(/\+/g, ' ')).toContain("LastChangeDateTime gt datetimeoffset'2027-01-01T00:00:00Z'");
  });

  it('Oracle reads limit/offset pages and parses the items envelope', async () => {
    pinned.handler = () => json({
      items: [
        { ItemId: 11, ItemNumber: 'A-1', ItemDescription: 'Antenna', PrimaryUOMValue: 'Each', LastUpdateDate: '2027-01-01T10:00:00Z' },
        { ItemId: 12, ItemNumber: 'A-2', ItemDescription: 'Radio', PrimaryUOMCode: 'EA' },
      ],
    });
    const out = await fetchNativeErpItems(oracle, ORA_BASE, AUTH, 50);
    expect(out).toHaveLength(2);
    expect(out![0]).toMatchObject({ item_code: 'A-1', name: 'Antenna', unit: 'Each' });
    expect(pinned.calls[0]!.url).toContain('limit=50');
    expect(decodeURIComponent(pinned.calls[0]!.url)).toContain("OrganizationCode='ORG1'");
  });

  it('any failed or unreadable page fails the whole read (no partial master)', async () => {
    pinned.handler = () => ({ status: 503, body: '{}' });
    await expect(fetchNativeErpItems(sap, SAP_BASE, AUTH, 10)).resolves.toBeNull();
    pinned.handler = () => ({ status: 200, body: 'not json' });
    await expect(fetchNativeErpItems(oracle, ORA_BASE, AUTH, 10)).resolves.toBeNull();
    pinned.handler = () => { throw new Error('down'); };
    await expect(fetchNativeErpItems(oracle, ORA_BASE, AUTH, 10)).resolves.toBeNull();
  });
});

describe('SAP native push (GAP-4682-UNCOVERED)', () => {
  it('fetches CSRF + cookie, PATCHes existing with If-Match, PATCHes its description', async () => {
    pinned.handler = (call) => {
      if (call.headers['x-csrf-token'] === 'Fetch') {
        return { status: 200, body: '{}', headers: { 'x-csrf-token': 'csrf-1', 'set-cookie': ['SAP_SESSION=abc; path=/', 'sap-usercontext=x; path=/'] } };
      }
      if (call.method === 'GET' && call.url.includes('A_ProductDescription')) {
        return { status: 200, body: '{}', headers: { etag: 'W/"desc-1"' } };
      }
      if (call.method === 'GET') return { status: 200, body: '{}', headers: { etag: 'W/"prod-1"' } };
      return { status: 204, body: '' };
    };
    const out = await pushNativeErpItems(sap, SAP_BASE, AUTH, [item('P1')]);
    expect(out).toEqual({ pushed: 1, failed: 0, errors: [] });
    const writes = pinned.calls.filter((c) => c.method === 'PATCH');
    expect(writes).toHaveLength(2);
    expect(writes[0]!.headers['x-csrf-token']).toBe('csrf-1');
    expect(writes[0]!.headers.cookie).toBe('SAP_SESSION=abc; sap-usercontext=x');
    expect(writes[0]!.headers['if-match']).toBe('W/"prod-1"');
    expect(JSON.parse(writes[0]!.body!)).toEqual({ BaseUnit: 'EA' });
    expect(writes[1]!.url).toContain('A_ProductDescription');
    expect(writes[1]!.headers['if-match']).toBe('W/"desc-1"');
    expect(JSON.parse(writes[1]!.body!)).toEqual({ ProductDescription: 'Item P1' });
  });

  it('creates a missing product, and a missing description on an existing one', async () => {
    pinned.handler = (call) => {
      if (call.headers['x-csrf-token'] === 'Fetch') return { status: 200, body: '{}', headers: { 'x-csrf-token': 'Required' } };
      if (call.method === 'GET' && call.url.includes("A_Product('NEW')")) return { status: 404, body: '{}' };
      if (call.method === 'GET' && call.url.includes('A_ProductDescription')) return { status: 404, body: '{}' };
      if (call.method === 'GET') return { status: 200, body: '{}' };
      return { status: 201, body: '{}' };
    };
    const out = await pushNativeErpItems(sap, SAP_BASE, AUTH, [item('NEW'), item('OLD')]);
    expect(out).toEqual({ pushed: 2, failed: 0, errors: [] });
    const posts = pinned.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[0]!.body!)).toMatchObject({ Product: 'NEW', BaseUnit: 'EA' });
    expect(posts[1]!.url).toContain('/A_ProductDescription?');
    expect(JSON.parse(posts[1]!.body!)).toEqual({ Product: 'OLD', Language: 'EN', ProductDescription: 'Item OLD' });
    // A 'Required' CSRF answer is not a token: writes carry no csrf header.
    expect(posts.every((c) => c.headers['x-csrf-token'] === undefined)).toBe(true);
  });

  it('names every SAP failure instead of swallowing it', async () => {
    pinned.handler = (call) => {
      if (call.headers['x-csrf-token'] === 'Fetch') return { status: 200, body: '{}', headers: {} };
      if (call.url.includes("A_Product('R500')")) return { status: 500, body: '{}' };
      if (call.url.includes("A_Product('C400')") && call.method === 'GET') return { status: 404, body: '{}' };
      if (call.method === 'POST') return { status: 400, body: '{}' };
      if (call.url.includes("A_Product('DOWN')")) throw new Error('down');
      return { status: 200, body: '{}' };
    };
    const out = await pushNativeErpItems(sap, SAP_BASE, AUTH, [item('R500'), item('C400'), item('DOWN')]);
    expect(out.pushed).toBe(0);
    expect(out.failed).toBe(3);
    expect(out.errors[0]).toContain('SAP read R500 answered 500');
    expect(out.errors[1]).toContain('SAP create C400 answered 400');
    expect(out.errors[2]).toContain('SAP unreachable for DOWN');
  });
});

describe('Oracle native push (GAP-4682-UNCOVERED)', () => {
  it('resolves ItemId by lookup and PATCHes it; creates when absent', async () => {
    pinned.handler = (call) => {
      if (call.method === 'GET' && decodeURIComponent(call.url).includes("ItemNumber='EXISTS'")) {
        return json({ items: [{ ItemId: 4242, ItemNumber: 'EXISTS' }] });
      }
      if (call.method === 'GET') return json({ items: [] });
      return { status: call.method === 'POST' ? 201 : 200, body: '{}' };
    };
    const out = await pushNativeErpItems(oracle, ORA_BASE, AUTH, [item('EXISTS'), item('FRESH')]);
    expect(out).toEqual({ pushed: 2, failed: 0, errors: [] });
    const patch = pinned.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toContain('/itemsV2/4242');
    expect(JSON.parse(patch.body!)).toEqual({ ItemDescription: 'Item EXISTS', PrimaryUOMValue: 'EA' });
    const post = pinned.calls.find((c) => c.method === 'POST')!;
    expect(JSON.parse(post.body!)).toMatchObject({ ItemNumber: 'FRESH', OrganizationCode: 'ORG1' });
  });

  it('names Oracle lookup/update/create failures', async () => {
    pinned.handler = (call) => {
      if (call.method === 'GET' && decodeURIComponent(call.url).includes("ItemNumber='L500'")) return { status: 500, body: '{}' };
      if (call.method === 'GET' && decodeURIComponent(call.url).includes("ItemNumber='U409'")) {
        return json({ items: [{ ItemId: 7, ItemNumber: 'U409' }] });
      }
      if (call.method === 'GET') return json({ items: [] });
      if (call.method === 'PATCH') return { status: 409, body: '{}' };
      return { status: 400, body: '{}' };
    };
    const out = await pushNativeErpItems(oracle, ORA_BASE, AUTH, [item('L500'), item('U409'), item('C400')]);
    expect(out.pushed).toBe(0);
    expect(out.failed).toBe(3);
    expect(out.errors[0]).toContain('Oracle lookup L500 answered 500');
    expect(out.errors[1]).toContain('Oracle update U409 answered 409');
    expect(out.errors[2]).toContain('Oracle create C400 answered 400');
  });
});

describe('native payload door (GAP-4682-UNCOVERED)', () => {
  it('maps item-shaped payloads (item_code / Product / ItemNumber) and pushes them', async () => {
    pinned.handler = (call) => (call.method === 'GET' ? json({ items: [] }) : { status: 201, body: '{}' });
    const err = await pushNativeErpPayload(oracle, ORA_BASE, AUTH, {
      items: [
        { item_code: 'X1', name: 'One', unit: 'EA' },
        { ItemNumber: 'X2', ItemDescription: 'Two', PrimaryUOMValue: 'Each' },
        { note: 'no code here' },
        'junk',
      ],
    });
    expect(err).toBeNull();
    const posts = pinned.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[1]!.body!)).toMatchObject({ ItemNumber: 'X2', ItemDescription: 'Two' });
  });

  it('refuses a payload with no item_code by name, and surfaces the first push error', async () => {
    pinned.handler = () => json({ items: [] });
    await expect(pushNativeErpPayload(sap, SAP_BASE, AUTH, { hello: 'world' }))
      .resolves.toContain('SAP OData adapter syncs the item master');
    await expect(pushNativeErpPayload(oracle, ORA_BASE, AUTH, { items: [] }))
      .resolves.toContain('Oracle Fusion REST adapter syncs the item master');
    pinned.handler = (call) => (call.method === 'GET' ? { status: 500, body: '{}' } : { status: 200, body: '{}' });
    await expect(pushNativeErpPayload(oracle, ORA_BASE, AUTH, { code: 'Z9', name: 'Nine' }))
      .resolves.toContain('Oracle lookup Z9 answered 500');
  });
});
