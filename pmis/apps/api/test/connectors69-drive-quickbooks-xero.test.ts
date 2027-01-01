import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// Mock-HTTP seam: the pinned transport is routed to an in-process provider
// stub. Production keeps resolve-then-pin (SSRF/DNS-rebinding blocked) and
// fixed provider hosts; no real credential or network is used here.
const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
const driveFiles = new Map<string, { id: string; name: string; body: Buffer }>();

vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    resolveWebhookUrl: async (raw: string) => {
      const url = new URL(raw);
      return { target: { url, host: url.hostname, addresses: [] } };
    },
    requestPinnedHttpsBody: async (
      target: { url: URL },
      opts: { method: string; headers: Record<string, string>; body?: string | Buffer },
    ) => {
      const url = target.url.toString();
      const bodyText = Buffer.isBuffer(opts.body) ? opts.body.toString('latin1') : (opts.body ?? '');
      calls.push({ url, method: opts.method, headers: opts.headers, body: bodyText });
      const json = (body: unknown, status = 200) => ({
        status, body: Buffer.from(JSON.stringify(body)), headers: {},
      });
      // OAuth token endpoints (Google / Intuit / Xero).
      if (url.includes('oauth2.googleapis.com/token')) return json({ access_token: 'drive-token', expires_in: 3600 });
      if (url.includes('oauth.platform.intuit.com')) return json({ access_token: 'qb-token', expires_in: 3600 });
      if (url.includes('identity.xero.com/connect/token')) return json({ access_token: 'xero-token', expires_in: 1800 });
      // Google Drive v3.
      if (url.includes('googleapis.com/drive/v3/about')) return json({ user: { emailAddress: 'admin@example.com' } });
      if (url.includes('googleapis.com/upload/drive/v3/files')) {
        const key = /"storage_key":"([^"]+)"/.exec(bodyText)?.[1] ?? '';
        const id = `drive-${driveFiles.size + 1}`;
        const start = bodyText.indexOf('\r\n\r\n', bodyText.indexOf('application/octet-stream')) + 4;
        const end = bodyText.lastIndexOf('\r\n--');
        driveFiles.set(key, { id, name: key, body: Buffer.from(bodyText.slice(start, end), 'latin1') });
        return json({ id, name: key }, 201);
      }
      if (url.includes('googleapis.com/drive/v3/files?')) {
        const q = decodeURIComponent(url);
        const key = /value='([^']+)'/.exec(q)?.[1] ?? '';
        const f = driveFiles.get(key);
        return json({ files: f ? [{ id: f.id, name: f.name, size: String(f.body.length) }] : [] });
      }
      const driveFile = /googleapis\.com\/drive\/v3\/files\/([^?]+)/.exec(url);
      if (driveFile) {
        const entry = [...driveFiles.entries()].find(([, f]) => f.id === driveFile[1]);
        if (opts.method === 'DELETE') {
          if (entry) driveFiles.delete(entry[0]);
          return { status: 204, body: Buffer.alloc(0), headers: {} };
        }
        if (url.includes('alt=media') && entry) return { status: 200, body: entry[1].body, headers: {} };
        return json({ error: 'not found' }, 404);
      }
      // QuickBooks Online.
      if (url.includes('quickbooks.api.intuit.com') && url.includes('/999999/')) {
        return json({ error: 'unauthorized' }, 401);
      }
      if (url.includes('quickbooks.api.intuit.com') && url.includes('/companyinfo/')) {
        return json({ CompanyInfo: { CompanyName: 'Acme', Id: '934123' } });
      }
      if (url.includes('quickbooks.api.intuit.com') && url.includes('/query')) {
        const q = decodeURIComponent(url);
        if (q.includes('FROM Account')) return json({ QueryResponse: { Account: [{ Id: '35', Name: 'Sales', AccountType: 'Income' }] } });
        if (q.includes('FROM Invoice')) return json({ QueryResponse: { Invoice: [{ Id: '130', DocNumber: '1001', TotalAmt: 42 }] } });
        return json({ QueryResponse: { Item: [{ Id: '7', Sku: 'ANT-1', Name: 'Antenna', QtyOnHand: 3 }] } });
      }
      if (url.includes('quickbooks.api.intuit.com') && opts.method === 'POST') {
        return json(url.includes('/invoice') ? { Invoice: { Id: '131' } } : { Item: { Id: '8' } });
      }
      // Xero.
      if (url.includes('api.xero.com') && url.endsWith('/Organisation')) {
        return json({ Organisations: [{ Name: 'Acme', OrganisationID: 'org-1' }] });
      }
      if (url.includes('api.xero.com') && url.endsWith('/Accounts')) {
        return json({ Accounts: [{ AccountID: 'a1', Code: '200', Name: 'Sales' }] });
      }
      if (url.includes('api.xero.com') && url.endsWith('/Invoices')) {
        return opts.method === 'POST'
          ? json({ Invoices: [{ InvoiceID: 'inv-1' }] })
          : json({ Invoices: [{ InvoiceID: 'inv-0', InvoiceNumber: 'INV-1' }] });
      }
      if (url.includes('api.xero.com') && url.endsWith('/Items')) {
        return opts.method === 'POST'
          ? json({ Items: [{ ItemID: 'i2', Code: 'ANT-1' }] })
          : json({ Items: [{ ItemID: 'i1', Code: 'ANT-1', Name: 'Antenna' }] });
      }
      return json({ error: `unhandled ${opts.method} ${url}` }, 404);
    },
  };
});

import { GoogleDriveClient, googleDriveConfig, googleDriveMissing, parseGoogleDriveSecret } from '../src/integrations/google-drive';
import { erpNativeConfig } from '../src/common/erp-native-adapters';
import {
  createAccountingInvoice, fetchNativeErpItems, probeNativeErp,
  pushNativeErpItems, readAccountingEntity,
} from '../src/integrations/erp-native-client';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { parseErpSecret } from '../src/common/erp-native-providers';
import { ProtectedStorage, type MetaStore, type ObjectStorage } from '../src/documents/storage.service';
import { Readable } from 'node:stream';

const sealed = JSON.stringify({ client_secret: 'cs-value', refresh_token: 'rt-value' });

describe('connectors69 Google Drive document storage', () => {
  it('activation only: missing names every value, complete config has none', () => {
    expect(googleDriveMissing({}, null)).toEqual(['client_id', 'client_secret', 'refresh_token']);
    expect(googleDriveMissing({ client_id: 'cid' }, sealed)).toEqual([]);
    expect(parseGoogleDriveSecret('bare-secret')).toEqual({ clientSecret: '', refreshToken: '' });
    expect(connectorTemplate('google_drive')?.secret_fields).toEqual(['client_secret', 'refresh_token']);
  });

  it('probe + upload/download/delete round-trip by storage key over Drive v3', async () => {
    const client = new GoogleDriveClient(
      googleDriveConfig({ client_id: 'cid', folder_id: 'folder-1', document_storage_destination: 'google_drive' }),
      parseGoogleDriveSecret(sealed));
    expect((await client.probe()).ok).toBe(true);
    const key = 'docs/2027/01/11111111-1111-4111-8111-111111111111';
    const uploaded = await client.upload(key, Buffer.from('ciphertext-bytes'));
    expect(uploaded.id).toBeTruthy();
    expect((await client.download(key, 1024)).toString()).toBe('ciphertext-bytes');
    await expect(client.upload(key, Buffer.from('again'))).rejects.toThrow('already exists');
    await client.remove(key);
    await expect(client.download(key, 1024)).rejects.toThrow('not found');
    await client.remove(key); // delete is idempotent
    const tokenCall = calls.find((c) => c.url.includes('oauth2.googleapis.com/token'));
    expect(tokenCall?.body).toContain('grant_type=refresh_token');
    expect(calls.some((c) => c.url.includes('uploadType=multipart'))).toBe(true);
  });
});

describe('connectors69 QuickBooks Online + Xero native adapters', () => {
  const qbCfg = erpNativeConfig(
    { quickbooks_realm_id: '934123', accounting_client_id: 'qb-client', company_code: '934123' }, 'quickbooks');
  const xeroCfg = erpNativeConfig(
    { xero_tenant_id: 'tenant-1', accounting_client_id: 'xero-client', company_code: 'tenant-1' }, 'xero');
  const cred = { secret: sealed, authType: 'oauth2' };

  it('templates are registered with sealed OAuth fields', () => {
    expect(connectorTemplate('quickbooks')?.required_config).toContain('quickbooks_realm_id');
    expect(connectorTemplate('xero')?.required_config).toContain('xero_tenant_id');
    expect(qbCfg.protocol).toBe('quickbooks_online');
    expect(xeroCfg.protocol).toBe('xero_accounting');
  });

  it('QuickBooks: probe, account/invoice read, item fetch, item + invoice create', async () => {
    expect((await probeNativeErp(qbCfg, 'https://quickbooks.api.intuit.com', {}, cred)).ok).toBe(true);
    expect(await readAccountingEntity(qbCfg, 'account', 5, cred)).toHaveLength(1);
    expect(await readAccountingEntity(qbCfg, 'invoice', 5, cred)).toHaveLength(1);
    const items = await fetchNativeErpItems(qbCfg, 'https://quickbooks.api.intuit.com', {}, 10, null, cred);
    expect(items?.[0]).toMatchObject({ item_code: 'ANT-1', name: 'Antenna' });
    const pushed = await pushNativeErpItems(qbCfg, 'https://quickbooks.api.intuit.com', {},
      [{ item_code: 'ANT-2', name: 'Dish', unit: null, quantity_on_hand: null, erp_updated_at: new Date().toISOString() }], cred);
    expect(pushed).toMatchObject({ pushed: 1, failed: 0 });
    expect(await createAccountingInvoice(qbCfg,
      { entity: 'invoice', customer_id: '58', amount: 42, doc_number: '1002' }, cred)).toBeNull();
    expect(await createAccountingInvoice(qbCfg, { entity: 'invoice', amount: 42 }, cred))
      .toContain('customer_id');
    expect(calls.some((c) => c.url.includes('oauth.platform.intuit.com'))).toBe(true);
  });

  it('Xero: probe, account/invoice read, item fetch, item + invoice create with tenant header', async () => {
    expect((await probeNativeErp(xeroCfg, 'https://api.xero.com', {}, cred)).ok).toBe(true);
    expect(await readAccountingEntity(xeroCfg, 'account', 5, cred)).toHaveLength(1);
    expect(await readAccountingEntity(xeroCfg, 'invoice', 5, cred)).toHaveLength(1);
    const items = await fetchNativeErpItems(xeroCfg, 'https://api.xero.com', {}, 10, null, cred);
    expect(items?.[0]).toMatchObject({ item_code: 'ANT-1', name: 'Antenna' });
    const pushed = await pushNativeErpItems(xeroCfg, 'https://api.xero.com', {},
      [{ item_code: 'ANT-2', name: 'Dish', unit: null, quantity_on_hand: null, erp_updated_at: new Date().toISOString() }], cred);
    expect(pushed).toMatchObject({ pushed: 1, failed: 0 });
    expect(await createAccountingInvoice(xeroCfg,
      { entity: 'invoice', contact_id: 'contact-1', amount: 42, account_code: '200' }, cred)).toBeNull();
    const xeroCall = calls.find((c) => c.url.includes('api.xero.com'));
    expect(xeroCall?.headers['xero-tenant-id']).toBe('tenant-1');
  });

  it('migration + mirror identical, google_drive kind and driver registered', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root,
      'apps/api/prisma/migrations/202701010300_connectors69_drive_quickbooks_xero/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202701010300_connectors69_drive_quickbooks_xero.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain("'google_drive'");
    // 99999980: kinds are catalogue rows; ext_settings_json/ext_setting_save
    // read ext_integration_kinds, so registration is the INSERT, no text patch.
    expect(mig).toContain("INSERT INTO public.ext_integration_kinds (kind, sort_order) VALUES ('google_drive', 12)");
    expect(mig).not.toContain('no known kind entry to patch');
    expect(mig).not.toMatch(/pmis_(app|definer)/);
    expect(mig).toContain('google_drive_setting()');
    expect(mig).toContain("'quickbooks','xero'");
  });
});

describe('connectors69 error handling is explicit, never swallowed', () => {
  it('storage remove propagates an envelope lookup failure and deletes nothing', async () => {
    let rawRemoved = false;
    const raw: ObjectStorage = {
      driver: 'local',
      put: async () => undefined,
      putFile: async () => undefined,
      get: async () => Readable.from([]),
      remove: async () => { rawRemoved = true; },
      putStream: async () => undefined,
    };
    const meta = {
      get: async () => { throw new Error('envelope store unavailable'); },
      delete: async () => undefined,
    } as unknown as MetaStore;
    const store = new ProtectedStorage(raw, meta,
      { activeId: 'k1', keys: new Map([['k1', Buffer.alloc(32)]]) },
      null, 'fail_closed', { log: async () => undefined });
    await expect(store.remove('docs/2027/01/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))
      .rejects.toThrow('envelope store unavailable');
    expect(rawRemoved).toBe(false);
  });

  it('the five repaired sites log or surface the error instead of discarding it', () => {
    const root = join(__dirname, '..', 'src');
    const storage = readFileSync(join(root, 'documents', 'storage.service.ts'), 'utf8');
    expect(storage).toContain('storage envelope lookup failed for replace routing');
    expect(storage).toContain('storage cleanup after envelope write failure could not remove');
    expect(storage).toContain('storage envelope lookup failed before remove');
    const erpSync = readFileSync(join(root, 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    expect(erpSync).toContain('erp account_read failed for');
    expect(erpSync).toContain('accountReadError');
    const client = readFileSync(join(root, 'integrations', 'erp-native-client.ts'), 'utf8');
    expect(client).toContain('erp item read failed for');
    expect(client).toContain('erp item read failed for dynamics');
    expect(client).toContain('erp item read failed for odoo');
    expect(client).toContain('erp item read failed for netsuite');
    expect(client).toContain('read answered ${res?.status');
    expect(storage).toContain('google drive setting unreadable, refusing to route documents');
    expect(storage).toContain('google drive setting door missing');
    for (const src of [storage, erpSync, client]) {
      expect(src).not.toMatch(/readAccountingEntity\([^)]*\)\.catch/);
      expect(src).not.toMatch(/this\.meta\.get\(key\)\.catch/);
      expect(src).not.toMatch(/raw\.remove\(key\)\.catch/);
    }
  });

  it('a refused accounting read throws with the provider status, never null', async () => {
    const badCfg = erpNativeConfig(
      { quickbooks_realm_id: '999999', accounting_client_id: 'qb-client', company_code: '999999' }, 'quickbooks');
    await expect(readAccountingEntity(badCfg, 'account', 1, { secret: sealed, authType: 'oauth2' }))
      .rejects.toThrow('quickbooks account read answered 401');
  });

  it('a malformed sealed envelope throws; a plain secret stays plain', () => {
    expect(() => parseErpSecret('{broken')).toThrow('sealed ERP secret envelope is not valid JSON');
    expect(parseErpSecret('plain-secret')).toEqual({ secret: 'plain-secret' });
    expect(() => parseGoogleDriveSecret('{broken'))
      .toThrow('google drive sealed secret envelope is not valid JSON');
    expect(parseGoogleDriveSecret('bare-secret')).toEqual({ clientSecret: '', refreshToken: '' });
  });
});
