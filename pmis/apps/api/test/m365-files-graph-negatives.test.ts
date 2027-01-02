import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  m365AuthorizeUrl, m365CodeExchangeBody, m365Config, m365DelegatedScope, m365Endpoints,
  m365GraphUrlAllowed, m365JoinPath, m365TransferUrlAllowed, m365ValidFileName, mapM365Item,
  parseM365Secret,
} from '../src/integrations/m365-files-graph';

/**
 * SharePoint / OneDrive Graph helpers, negative paths: unknown clouds fall
 * back to global (never a guessed sovereign endpoint), bad names and
 * unparseable secrets are refused, and the OAuth bodies carry exactly the
 * admin-entered data. Split from m365-files.test.ts.
 */
describe('m365 graph negatives', () => {
  it('unknown cloud falls back to global; known clouds keep their endpoints', () => {
    expect(m365Endpoints('nonsense').graphBase).toBe(m365Endpoints('global').graphBase);
    expect(m365Endpoints(undefined).graphBase).toBe(m365Endpoints('global').graphBase);
    expect(m365Endpoints('china').graphBase).toContain('chinacloudapi');
    expect(m365DelegatedScope(m365Endpoints('global'))).toContain('offline_access');
    expect(m365DelegatedScope(m365Endpoints('global'))).toContain('Files.ReadWrite.All');
  });

  it('authorize URL and code exchange carry state, scope and only the stored secret', () => {
    const cfg = m365Config({
      tenant_id: 'tenant-1', client_id: 'client-1',
      oauth_redirect_uri: 'https://pmis.example.test/callback',
    });
    const url = new URL(m365AuthorizeUrl(cfg, 'state-123'));
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.pathname).toContain('/tenant-1/');
    const body = new URLSearchParams(m365CodeExchangeBody(cfg, { client_secret: 's3cret' }, 'code-9'));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('code-9');
    expect(body.get('client_secret')).toBe('s3cret');
    const bare = new URLSearchParams(m365CodeExchangeBody(cfg, {}, 'code-9'));
    expect(bare.has('client_secret')).toBe(false);
  });

  it('bad file names and unparseable secrets are refused, never guessed', () => {
    expect(m365ValidFileName('')).toBe(false);
    expect(m365ValidFileName('   ')).toBe(false);
    expect(m365ValidFileName('a/b.txt')).toBe(false);
    expect(m365ValidFileName('name.')).toBe(false);
    expect(m365ValidFileName('x'.repeat(256))).toBe(false);
    expect(m365ValidFileName('decision-1.txt')).toBe(true);
    expect(parseM365Secret('{not json')).toEqual({});
    expect(parseM365Secret('{"refresh_token":123}')).toEqual({});
    expect(parseM365Secret(null)).toEqual({});
    expect(parseM365Secret('{"client_secret":123}')).toEqual({});
  });

  it('join path trims empty segments and never invents a folder', () => {
    expect(m365JoinPath(undefined, 'a.txt')).toBe('a.txt');
    expect(m365JoinPath('/PMIS//Decisions/', 'a.txt')).toBe('PMIS/Decisions/a.txt');
    expect(m365JoinPath('', 'a.txt')).toBe('a.txt');
  });
});

describe('m365 SSRF host allowlist (Graph token, upload and download URLs)', () => {
  it('graph URLs: only the configured cloud Graph host may receive the token', () => {
    expect(m365GraphUrlAllowed('https://graph.microsoft.com/v1.0/me/drive', 'global')).toBe(true);
    expect(m365GraphUrlAllowed('https://graph.microsoft.com/v1.0/drives/x/items/y/copy/monitor', 'gcc')).toBe(true);
    expect(m365GraphUrlAllowed('https://graph.microsoft.us/v1.0/me', 'gcc_high')).toBe(true);
    expect(m365GraphUrlAllowed('https://dod-graph.microsoft.us/v1.0/me', 'dod')).toBe(true);
    expect(m365GraphUrlAllowed('https://microsoftgraph.chinacloudapi.cn/v1.0/me', 'china')).toBe(true);
    // A sovereign host is not the configured cloud, and look-alikes never pass.
    expect(m365GraphUrlAllowed('https://graph.microsoft.us/v1.0/me', 'global')).toBe(false);
    for (const bad of [
      'https://evil.example/v1.0/me',
      'https://graph.microsoft.com.evil.example/v1.0/me',
      'https://evilgraph.microsoft.com/v1.0/me',
      'https://graph.microsoft.com@evil.example/v1.0/me',
      'http://graph.microsoft.com/v1.0/me',
      'https://graph.microsoft.com:8443/v1.0/me',
      'https://127.0.0.1/v1.0/me',
      'https://[::1]/v1.0/me',
      'not a url',
      '',
    ]) {
      expect(m365GraphUrlAllowed(bad, 'global')).toBe(false);
    }
  });

  it('transfer URLs: real SharePoint/OneDrive hosts only, dot-boundary suffixes', () => {
    for (const good of [
      'https://contoso.sharepoint.com/_api/v2.0/drives/x/items/y/uploadSession',
      'https://contoso-my.sharepoint.com/personal/a/_layouts/15/download.aspx?x=1',
      'https://contoso.sharepoint.us/sites/pmo/file.pdf',
      'https://contoso.sharepoint-mil.us/sites/pmo/file.pdf',
      'https://contoso.sharepoint.cn/sites/pmo/file.pdf',
      'https://api.onedrive.com/rup/session',
      'https://onedrive.live.com/download?resid=1',
      'https://public.dm.files.1drv.com/y4mabc/file.pdf',
      'https://storage.live.com/items/1',
      'https://graph.microsoft.com/v1.0/me/drive/items/1/content',
    ]) {
      expect(m365TransferUrlAllowed(good)).toBe(true);
    }
    for (const bad of [
      'https://evil.example/file.pdf',
      'https://sharepoint.com.evil.example/file.pdf',
      'https://evilsharepoint.com/file.pdf',
      'https://contoso.sharepoint.com@evil.example/file.pdf',
      'https://1drv.com.evil.example/file.pdf',
      'https://evil1drv.com/file.pdf',
      'http://contoso.sharepoint.com/file.pdf',
      'https://contoso.sharepoint.com:8443/file.pdf',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/file.pdf',
      '',
    ]) {
      expect(m365TransferUrlAllowed(bad)).toBe(false);
    }
  });

  it('item mapping drops a download URL on a non-Microsoft host, keeps a SharePoint one', () => {
    const bad = mapM365Item({ id: 'i1', name: 'a.pdf', '@microsoft.graph.downloadUrl': 'https://evil.example/dl' });
    expect(bad.download_url).toBeNull();
    const good = mapM365Item({
      id: 'i1', name: 'a.pdf',
      '@microsoft.graph.downloadUrl': 'https://contoso-my.sharepoint.com/personal/a/download.aspx?x=1',
    });
    expect(good.download_url).toContain('contoso-my.sharepoint.com');
  });
});

describe('m365 service wiring of the SSRF allowlist', () => {
  const service = readFileSync(
    join(__dirname, '..', 'src', 'integrations', 'm365-files.service.ts'), 'utf8');

  it('the Graph host check runs before the token is fetched, transfers and redirects are checked', () => {
    const graphFn = service.slice(service.indexOf('private async graph('));
    expect(graphFn.indexOf('m365GraphUrlAllowed(url, ctx.cfg.cloud)'))
      .toBeLessThan(graphFn.indexOf('this.accessToken('));
    expect(service).toContain('m365TransferUrlAllowed(uploadUrl)');
    expect(service).toContain('m365TransferUrlAllowed(resolved)');
    expect(service).not.toContain("redirect: 'follow'");
  });
});
