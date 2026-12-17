import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  m365Config, m365CreateLinkBody, m365DecisionDocument, m365DecisionFileName, m365DrivePath,
  m365Endpoints, m365InviteBody, m365ItemPathRef, m365MissingConfig, m365TokenRequest,
  m365ValidFileName, mapM365Item, parseM365Secret,
} from '../src/integrations/m365-files.graph';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('SharePoint / OneDrive Graph helpers (migration 12317)', () => {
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

describe('SharePoint / OneDrive wiring (migration 12317)', () => {
  const migration = read('apps/api/prisma/migrations/12317_m365_files_sharepoint_onedrive/migration.sql');
  const mirror = read('db/sql/12317_m365_files_sharepoint_onedrive.sql');
  const service = read('apps/api/src/integrations/m365-files.service.ts');
  const controller = read('apps/api/src/integrations/external-integrations.controller.ts');
  const appModule = read('apps/api/src/app.module.ts');
  const settingsUi = read('apps/web/src/pages/settings/ExternalIntegrations.tsx');

  it('migration and mirror are identical, kinds registered additively, RLS forced', () => {
    expect(mirror).toBe(migration);
    expect(migration).toContain("'sharepoint', 7");
    expect(migration).toContain("'onedrive', 8");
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
    expect(appModule).toContain('M365FilesController');
    expect(appModule).toContain('M365FilesService');
    expect(settingsUi).toContain('sharepoint:');
    expect(settingsUi).toContain('onedrive:');
    expect(settingsUi).toContain('M365Activity');
  });
});
