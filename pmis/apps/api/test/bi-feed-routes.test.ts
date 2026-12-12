import { describe, expect, it } from 'vitest';
import { tokenMayCall } from '../src/auth/token-routes';

/** BI feed (migration 1701): the scope reaches only GET /bi, nothing else, and no other scope reaches /bi. */
describe('reports:bi_read token scope', () => {
  const s = ['reports:bi_read'];
  it('allows GET on /bi/datasets and one dataset', () => {
    expect(tokenMayCall(s, 'GET', '/bi/datasets')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/datasets/sites')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata/$metadata')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata/sites')).toBe(true);
  });
  it('refuses writes, other prefixes and a lookalike prefix', () => {
    expect(tokenMayCall(s, 'POST', '/bi/datasets')).toBe(false);
    expect(tokenMayCall(s, 'POST', '/bi/odata/sites')).toBe(false);
    expect(tokenMayCall(['reports:read', 'sites:read'], 'GET', '/bi/odata/sites')).toBe(false);
    expect(tokenMayCall(s, 'GET', '/reports/library')).toBe(false);
    expect(tokenMayCall(s, 'GET', '/sites')).toBe(false);
    expect(tokenMayCall(s, 'GET', '/bix')).toBe(false);
  });
  it('is not reached by the other scopes', () => {
    expect(tokenMayCall(['reports:read', 'registers:read', 'sites:read'], 'GET', '/bi/datasets')).toBe(false);
  });
});
