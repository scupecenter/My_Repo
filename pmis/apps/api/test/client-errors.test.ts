import { describe, expect, it } from 'vitest';
import { sanitiseClientError } from '../src/logs/client-errors.controller';

/** Report2 opportunity 5: the receiver keeps only short, plain fields and the route path. */
describe('client error sanitising', () => {
  it('clips fields and drops the route query and fragment', () => {
    const r = sanitiseClientError({ message: 'x'.repeat(900), route: '/sites/1?token=secret#top', stack: 'y'.repeat(9000) });
    expect(r.message).toHaveLength(500);
    expect(r.route).toBe('/sites/1');
    expect(r.stack).toHaveLength(4000);
  });
  it('turns junk into empty fields', () => {
    expect(sanitiseClientError(null)).toEqual({ message: '', route: '', stack: '' });
    expect(sanitiseClientError({ message: 5, route: {}, stack: [] })).toEqual({ message: '', route: '', stack: '' });
  });
});
