/**
 * SCIM field mapping + pagination (package 10). Core attributes land on the
 * local user through the one scim_upsert door; the enterprise extension and
 * any other scalar custom attribute are carried namespaced (custom_*), so a
 * provider can never write a local-owned field (role, permissions, admin
 * flags) through provisioning. Conflict policy: core mapping wins, custom
 * attributes never override it, and a conflicting email/external_id pair is
 * refused by the door, never merged. Pagination is unbounded: count absent
 * returns everything, count present returns exactly that page size.
 */
const LOCAL_OWNED = new Set([
  'role', 'roles', 'permissions', 'is_admin', 'isAdmin', 'admin', 'groups',
  'password', 'id', 'externalId', 'userName', 'displayName', 'active', 'emails',
  'name', 'schemas', 'meta',
]);
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';

const snake = (k: string): string =>
  k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();

export function scimCustomAttrs(body: Record<string, unknown>): Record<string, string> {
  const attrs: Record<string, string> = {};
  const put = (key: string, value: unknown, custom: boolean): void => {
    if (typeof value !== 'string' || !value.trim()) return;
    const name = custom ? `custom_${snake(key)}` : snake(key);
    if (!(name in attrs)) attrs[name] = value.trim().slice(0, 500);
  };
  const name = (body.name ?? {}) as Record<string, unknown>;
  put('given_name', name.givenName, false);
  put('family_name', name.familyName, false);
  put('title', body.title, false);
  put('department', body.department, false);
  const ent = (body[ENTERPRISE] ?? {}) as Record<string, unknown>;
  put('department', ent.department, false);
  put('employee_number', ent.employeeNumber, true);
  for (const [k, v] of Object.entries(ent)) {
    if (!LOCAL_OWNED.has(k) && k !== 'department' && k !== 'employeeNumber') put(k, v, true);
  }
  for (const [k, v] of Object.entries(body)) {
    if (LOCAL_OWNED.has(k) || k === ENTERPRISE || k === 'title' || k === 'department') continue;
    put(k, v, true);
  }
  return attrs;
}

export function scimPageSlice<T>(items: T[], startIndex?: string, count?: string):
  { totalResults: number; startIndex: number; itemsPerPage: number; Resources: T[] } {
  const start = Math.max(1, Number.parseInt(startIndex ?? '1', 10) || 1);
  const parsed = count === undefined ? NaN : Number.parseInt(count, 10);
  const size = Number.isFinite(parsed) && parsed >= 1 ? parsed : items.length;
  const page = items.slice(start - 1, start - 1 + size);
  return { totalResults: items.length, startIndex: start, itemsPerPage: page.length, Resources: page };
}
