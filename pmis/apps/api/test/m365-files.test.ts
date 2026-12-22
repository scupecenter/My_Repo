import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  m365Config, m365CreateLinkBody, m365DecisionDocument, m365DecisionFileName, m365DrivePath,
  m365Endpoints, m365InviteBody, m365ItemPathRef, m365MissingConfig, m365TokenRequest,
  m365ValidFileName, mapM365Item, parseM365Secret,
} from '../src/integrations/m365-files-graph';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('SharePoint / OneDrive Graph helpers (migration 99985)', () => {
  it('activation only: a complete admin config has nothing missing, an empty one lists every value', () => {
    const sp = m365Config({
      tenant_id: 'tenant-1', client_id: 'client-1', site_hostname: 'contoso.sharepoint.com',
      site_path: '/sites/pmo', root_folder: 'PMIS', auto_link_decisions: true,
    });
    expect(m365MissingConfig('sharepoint', sp, parseM365Secret('{"client_secret":"s3cret-value"}'))).toEqual([]);
    expect(m365MissingConfig('sharepoint', m365Config({}), parseM365Secret(null))).toEqual([
      'tenant_id', 'client_id', 'secret.client_secret', 'site_hostname', 'site_path',
    ]);
    const od = m365Config({ tenant_id: 't', client_id: 'c', user_principal_name: 'owner@contoso.com' });
    expect(m365MissingConfig('onedrive', od, parseM365Secret('bare-secret'))).toEqual([]);
    const delegated = m365Config({ tenant_id: 't', client_id: 'c', auth_mode: 'delegated_refresh' });
    expect(m365MissingConfig('onedrive', delegated, parseM365Secret('{"client_secret":"x"}')))
      .toEqual(['secret.refresh_token']);
  });

  it('OAuth token requests: app-only and delegated, per cloud', () => {
    const app = m365TokenRequest(
      m365Config({ tenant_id: 'tenant-1', client_id: 'client-1' }),
      parseM365Secret('{"client_secret":"shh"}'));
    expect(app.url).toBe('https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token');
    expect(app.body).toContain('grant_type=client_credentials');
    expect(app.body).toContain(encodeURIComponent('https://graph.microsoft.com/.default'));
    const delegated = m365TokenRequest(
      m365Config({ tenant_id: 't', client_id: 'c', auth_mode: 'delegated_refresh', cloud: 'gcc_high' }),
      parseM365Secret('{"client_secret":"shh","refresh_token":"rt"}'));
    expect(delegated.url).toBe('https://login.microsoftonline.us/t/oauth2/v2.0/token');
    expect(delegated.body).toContain('grant_type=refresh_token');
    expect(m365Endpoints('china').graphBase).toContain('chinacloudapi.cn');
    expect(m365Endpoints('nonsense').graphBase).toBe('https://graph.microsoft.com/v1.0');
  });

  it('drive and item paths for site, owner, delegated and explicit drive', () => {
    expect(m365DrivePath('sharepoint', m365Config({ site_hostname: 'h.sharepoint.com', site_path: '/sites/pmo' })))
      .toBe('/sites/h.sharepoint.com:/sites/pmo:/drive');
    expect(m365DrivePath('onedrive', m365Config({ user_principal_name: 'a@b.com' })))
      .toBe('/users/a%40b.com/drive');
    expect(m365DrivePath('onedrive', m365Config({ auth_mode: 'delegated_refresh' }))).toBe('/me/drive');
    expect(m365DrivePath('sharepoint', m365Config({ drive_id: 'drive-9' }))).toBe('/drives/drive-9');
    expect(m365ItemPathRef('')).toBe('/root');
    expect(m365ItemPathRef('PMIS/decisions')).toBe('/root:/PMIS/decisions:');
  });

  it('negatives: bad file names and unparseable secrets are refused, never guessed', () => {
    expect(m365ValidFileName('report.pdf')).toBe(true);
    for (const bad of ['a/b.pdf', 'a:b.pdf', 'a#b.pdf', 'name.', '']) {
      expect(m365ValidFileName(bad)).toBe(false);
    }
    expect(parseM365Secret('{"client_secret":')).toEqual({});
    expect(parseM365Secret('["x"]')).toEqual({});
    expect(parseM365Secret(null)).toEqual({});
  });

  it('sharing and invite bodies carry the admin defaults and explicit overrides', () => {
    expect(m365CreateLinkBody({ type: 'view', scope: 'organization' }))
      .toEqual({ type: 'view', scope: 'organization' });
    expect(m365InviteBody({ recipients: ['a@b.com'], roles: ['write'] })).toEqual({
      recipients: [{ email: 'a@b.com' }], roles: ['write'], requireSignIn: true, sendInvitation: true,
    });
  });

  it('decision document is stable per decision and item mapping keeps the download URL', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(m365DecisionFileName(id)).toBe(`decision-${id}.txt`);
    expect(m365DecisionDocument({ decision_id: id, meeting_id: 'm', body: 'Approved', created_at: null }))
      .toContain('Approved');
    const item = mapM365Item({
      id: 'i1', name: 'a.pdf', size: 10, webUrl: 'https://x/a.pdf',
      file: { mimeType: 'application/pdf' }, parentReference: { driveId: 'd1' },
      '@microsoft.graph.downloadUrl': 'https://x/dl',
    });
    expect(item).toMatchObject({ id: 'i1', is_folder: false, drive_id: 'd1', download_url: 'https://x/dl' });
  });
});

describe('SharePoint / OneDrive wiring (migration 99985)', () => {
  const migration = read('apps/api/prisma/migrations/99985_m365_files_sharepoint_onedrive/migration.sql');
  const mirror = read('db/sql/99985_m365_files_sharepoint_onedrive.sql');
  const service = read('apps/api/src/integrations/m365-files.service.ts');
  const controller = read('apps/api/src/settings/m365-files-settings.controller.ts');
  const settingsProviders = read('apps/api/src/settings/settings-controllers.providers.ts');
  const appModule = read('apps/api/src/app.module.ts');
  const settingsUi = read('apps/web/src/pages/settings/ExternalIntegrations.tsx');

  it('migration and mirror are identical, kinds registered additively, RLS forced', () => {
    expect(mirror).toBe(migration);
    expect(migration).toContain("'sharepoint', 22");
    expect(migration).toContain("'onedrive', 23");
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('m365_decision_enqueue');
    expect(migration).toContain('auto_link_decisions');
    expect(migration).toContain('ext_guarded()');
  });

  it('service covers test, files, copy, permissions, sharing and the decision link', () => {
    for (const needle of ['testConnection', 'listItems', 'createFolder', 'uploadBytes', 'download',
      'copyItem', 'patchItem', 'deleteItem', 'listPermissions', 'invite', 'shareLink',
      'deletePermission', 'linkDecisionDocument', 'processDecisionQueue', 'createUploadSession']) {
      expect(service).toContain(needle);
    }
    expect(controller).toContain('M365FilesController');
    expect(settingsProviders).toContain('M365FilesController');
    expect(appModule).toContain('SETTINGS_CONTROLLERS');
    expect(appModule).toContain('M365FilesService');
    expect(settingsUi).toContain('sharepoint:');
    expect(settingsUi).toContain('onedrive:');
    expect(settingsUi).toContain('M365Activity');
  });
});

import { afterEach, vi } from 'vitest';
import { M365FilesService } from '../src/integrations/m365-files.service';

describe('SharePoint / OneDrive journey with a mock Graph provider (migration 99985)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function harness(enabled = true) {
    const doors: string[] = [];
    const ext = {
      integrationSetting: vi.fn(async () => ({
        enabled,
        config: {
          tenant_id: 'tenant-1', client_id: 'client-1', site_hostname: 'contoso.sharepoint.com',
          site_path: '/sites/pmo', root_folder: 'PMIS', decision_folder: 'decisions',
          oauth_redirect_uri: 'https://pmis.example/settings/integrations',
        },
        secret: '{"client_secret":"top-secret-value"}',
      })),
      integrationSettingForJob: vi.fn(async () => ({
        enabled: true,
        config: { tenant_id: 'tenant-1', client_id: 'client-1', site_hostname: 'contoso.sharepoint.com', site_path: '/sites/pmo' },
        secret: '{"client_secret":"top-secret-value"}',
      })),
      integrationDoor: vi.fn(async (sql: { strings: string[] }) => {
        const text = sql.strings.join('?');
        doors.push(text);
        if (text.includes('m365_decision_get')) return { meeting_id: 'm-1', body: 'Approved the rollout', created_at: '2026-12-17T00:00:00Z' };
        if (text.includes('m365_decision_queue_json')) return { items: [{ id: 'q-1', decision_id: '11111111-1111-4111-8111-111111111111' }] };
        if (text.includes('m365_file_link_save')) return { id: 'link-1' };
        return { ok: true };
      }),
      integrationDoorJob: vi.fn(async (sql: { strings: string[] }) => {
        const text = sql.strings.join('?');
        doors.push(`job:${text}`);
        if (text.includes('m365_decision_queue_json')) return { items: [{ id: 'q-1', decision_id: '11111111-1111-4111-8111-111111111111' }] };
        if (text.includes('m365_decision_get')) return { meeting_id: 'm-1', body: 'Approved', created_at: null };
        if (text.includes('m365_file_link_save')) return { id: 'link-1' };
        return { ok: true };
      }),
      saveSetting: vi.fn(async () => ({ kind: 'sharepoint' })),
    };
    const calls: { url: string; method: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method?: string } = {}) => {
      calls.push({ url: String(url), method: init.method ?? 'GET' });
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      const u = String(url);
      if (u.includes('/oauth2/v2.0/token')) return json({ access_token: 'graph-token', expires_in: 3600, refresh_token: 'refresh-1' });
      if (u.includes('/drive?$select')) return json({ id: 'drive-1', driveType: 'documentLibrary' });
      if (u.includes('/content')) return json({ id: 'item-1', name: 'decision.txt', webUrl: 'https://contoso.sharepoint.com/item-1', parentReference: { driveId: 'drive-1' } });
      if (u.includes('/createLink')) return json({ id: 'perm-1', link: { webUrl: 'https://contoso.sharepoint.com/share', type: 'view', scope: 'organization' } });
      if (u.includes('/invite')) return json({ value: [{ id: 'perm-2' }] });
      if (u.includes('/permissions')) return json({ value: [{ id: 'perm-1' }] });
      if (u.includes('/items/item-1')) return json({ id: 'item-1', name: 'a.pdf', webUrl: 'https://x/a.pdf', file: { mimeType: 'application/pdf' }, '@microsoft.graph.downloadUrl': 'https://x/dl' });
      return json({ value: [] });
    }));
    const svc = new M365FilesService(ext as never, {} as never, { jobsEnabled: false } as never);
    return { svc, ext, doors, calls };
  }

  it('off kind refuses every operation before any provider call', async () => {
    const { svc, calls } = harness(false);
    await expect(svc.listItems('sharepoint', undefined, undefined)).rejects.toMatchObject({ code: 'action_forbidden' });
    expect(calls).toEqual([]);
  });

  it('test connection, upload, download, share, invite and decision link journey; secret never returned', async () => {
    const { svc } = harness();
    const test = await svc.testConnection('sharepoint', { reason: 'activation check' });
    expect(JSON.stringify(test)).not.toContain('top-secret-value');
    const up = await svc.upload('sharepoint', {
      name: 'a.pdf', content_base64: Buffer.from('hello').toString('base64'), reason: 'upload proof',
    });
    expect(up.item).toMatchObject({ id: 'item-1' });
    const dl = await svc.download('sharepoint', 'item-1');
    expect(dl.download_url).toBe('https://x/dl');
    const share = await svc.shareLink('sharepoint', 'item-1', { reason: 'share proof' });
    expect((share.link as { webUrl: string }).webUrl).toContain('/share');
    const invite = await svc.invite('sharepoint', 'item-1', { recipients: ['a@b.com'], reason: 'invite proof' });
    expect(invite.items).toHaveLength(1);
    const decision = await svc.linkDecisionDocument(
      'sharepoint', '11111111-1111-4111-8111-111111111111', { reason: 'decision document' });
    expect(decision.link).toMatchObject({ id: 'link-1' });
    expect(JSON.stringify([test, up, dl, share, decision])).not.toContain('top-secret-value');
    expect(JSON.stringify([test, up, dl, share, decision])).not.toContain('graph-token');
  });

  it('scheduled pass processes the queue as the signed job with no manual step', async () => {
    const { svc, doors } = harness();
    await svc.scheduledQueuePass();
    expect(doors.some((d) => d.startsWith('job:') && d.includes('m365_decision_queue_mark'))).toBe(true);
  });

  it('OAuth start returns an authorize URL and callback stores the refresh token encrypted via settings', async () => {
    const { svc, ext } = harness();
    const start = await svc.oauthStart('sharepoint', { reason: 'connect delegated' });
    expect(String(start.authorize_url)).toContain('/oauth2/v2.0/authorize');
    expect(String(start.authorize_url)).not.toContain('top-secret-value');
    const done = await svc.oauthCallback('sharepoint', { code: 'code-1', state: 'state-value-123456', reason: 'finish connect' });
    expect(done.connected).toBe(true);
    expect(ext.saveSetting).toHaveBeenCalledWith('sharepoint', expect.objectContaining({
      secret: expect.stringContaining('refresh-1'),
    }));
  });

  it('provider refusal surfaces as a problem, not a silent success', async () => {
    const { svc } = harness();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'invalidClient' } }), { status: 401 })));
    await expect(svc.testConnection('sharepoint', { reason: 'bad credentials' }))
      .rejects.toMatchObject({ code: 'service_unavailable' });
  });
});
