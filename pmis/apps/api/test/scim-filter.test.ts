import { describe, expect, it } from 'vitest';
import { scimFilterUserName } from '../src/common/scim-filter';

/**
 * SCIM list filter parsing (architecture item 23): RFC 7644 grammar through
 * the SCIMMY library. Entra probes with userName eq "<upn>"; anything the
 * door cannot answer exactly is refused, never silently widened to a list
 * of every provisioned user.
 */
describe('SCIM filter parsing (9632, scimmy)', () => {
  it('no filter lists everyone; the Entra probe names one user', () => {
    expect(scimFilterUserName(undefined)).toBeNull();
    expect(scimFilterUserName('')).toBeNull();
    expect(scimFilterUserName('userName eq "person@example.ly"')).toBe('person@example.ly');
    expect(scimFilterUserName('username eq "Person@Example.ly"')).toBe('Person@Example.ly');
  });

  it('an unparseable or unsupported filter is refused 400', () => {
    const detail = (filter: string): string => {
      try {
        scimFilterUserName(filter);
      } catch (e) {
        const err = e as { getStatus?: () => number; opts?: { detail?: string } };
        expect(err.getStatus?.()).toBe(400);
        return err.opts?.detail ?? '';
      }
      throw new Error(`filter was accepted: ${filter}`);
    };
    expect(detail('bogus filter')).toMatch(/does not parse/);
    expect(detail('active eq true')).toMatch(/not supported/);
    expect(detail('userName co "person"')).toMatch(/not supported/);
    expect(detail('userName eq "a@example.ly" and active eq true')).toMatch(/not supported/);
    expect(detail('emails[type eq "work"].value eq "a@example.ly"')).toMatch(/not supported/);
  });
});
