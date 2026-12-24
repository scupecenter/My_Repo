import { describe, expect, it } from 'vitest';
import {
  m365AuthorizeUrl, m365CodeExchangeBody, m365Config, m365DelegatedScope, m365Endpoints,
  m365JoinPath, m365ValidFileName, parseM365Secret,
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
