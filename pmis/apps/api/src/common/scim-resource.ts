import { createHash } from 'node:crypto';
import SCIMMY from 'scimmy';
import { problems } from './problem';

/**
 * SCIM 2.0 resource completeness (package 14): full attribute capture,
 * filter evaluation over the SCIMMY parse tree (the one SCIM stack, never a
 * regex), pagination, sorting, attribute projection and etags. Pure helpers:
 * the doors in external-integrations own auth, storage and audit.
 */

type Json = Record<string, unknown>;

const ATTRS = [
  'name', 'phoneNumbers', 'title', 'userType', 'preferredLanguage', 'locale',
  'timezone', 'profileUrl', 'photos', 'addresses', 'ims', 'roles', 'entitlements',
  'x509Certificates', 'nickName',
] as const;
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
const ENTERPRISE_ATTRS = ['employeeNumber', 'costCenter', 'organization', 'division', 'department', 'manager'] as const;

/** The storable attribute set of a SCIM user body: known attributes only, never a password or secret. */
export function scimAttrsOf(body: Json): Json {
  const out: Json = {};
  for (const k of ATTRS) if (body[k] !== undefined) out[k] = body[k];
  const ent = body[ENTERPRISE];
  if (ent && typeof ent === 'object') {
    for (const k of ENTERPRISE_ATTRS) {
      const v = (ent as Json)[k];
      if (v !== undefined) out[k] = v;
    }
  }
  return out;
}

/** Core/secret names a stored attr may never shadow on the returned resource. */
const RESERVED = new Set(['id', 'schemas', 'externalid', 'username', 'displayname', 'active',
  'emails', 'meta', 'password', 'secret', 'token', '__proto__', 'constructor', 'prototype']);

/** Spread stored attrs back onto a resource, enterprise fields under their extension urn.
 * Custom field-mapped local names are returned under their local name too. */
export function scimAttrsOnto(resource: Json, attrs: unknown): Json {
  if (!attrs || typeof attrs !== 'object') return resource;
  const a = attrs as Json;
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined || RESERVED.has(k.toLowerCase())) continue;
    if ((ENTERPRISE_ATTRS as readonly string[]).includes(k)) continue;
    resource[k] = v;
  }
  const ent: Json = {};
  for (const k of ENTERPRISE_ATTRS) if (a[k] !== undefined) ent[k] = a[k];
  if (Object.keys(ent).length > 0) resource[ENTERPRISE] = ent;
  return resource;
}

function fieldOf(resource: Json, attr: string): unknown {
  // Fully-qualified enterprise attribute: urn:...:enterprise:2.0:User:department
  const urn = `${ENTERPRISE}:`;
  const name = attr.toLowerCase().startsWith(urn.toLowerCase()) ? attr.slice(urn.length) : attr;
  const key = Object.keys(resource).find((k) => k.toLowerCase() === name.toLowerCase());
  if (key !== undefined) return resource[key];
  // Dotted sub-attribute: name.givenName, meta.lastModified, emails.value.
  const dot = name.indexOf('.');
  if (dot > 0) {
    const head = fieldOf(resource, name.slice(0, dot));
    const rest = name.slice(dot + 1);
    if (Array.isArray(head)) {
      return head.map((item) => (item && typeof item === 'object' ? fieldOf(item as Json, rest) : undefined))
        .filter((v) => v !== undefined);
    }
    if (head && typeof head === 'object') return fieldOf(head as Json, rest);
    return undefined;
  }
  // Enterprise attributes are also addressable bare (department eq "IT").
  const ent = resource[ENTERPRISE] as Json | undefined;
  if (ent) {
    const ek = Object.keys(ent).find((k) => k.toLowerCase() === name.toLowerCase());
    if (ek !== undefined) return ent[ek];
  }
  return undefined;
}

function compare(actual: unknown, op: string, expected: unknown): boolean {
  if (op === 'pr') return actual !== undefined && actual !== null && actual !== '';
  if (Array.isArray(actual)) return actual.some((v) => compare(v && typeof v === 'object' ? (v as Json).value : v, op, expected));
  if (actual === undefined || actual === null) return false;
  if (typeof actual === 'boolean' || typeof expected === 'boolean') {
    const a = actual === true || actual === 'true';
    const e = expected === true || expected === 'true';
    if (op === 'eq') return a === e;
    if (op === 'ne') return a !== e;
    return false;
  }
  const a = String(actual).toLowerCase();
  const e = String(expected ?? '').toLowerCase();
  switch (op) {
    case 'eq': return a === e;
    case 'ne': return a !== e;
    case 'co': return a.includes(e);
    case 'sw': return a.startsWith(e);
    case 'ew': return a.endsWith(e);
    case 'gt': return a > e;
    case 'ge': return a >= e;
    case 'lt': return a < e;
    case 'le': return a <= e;
    default: throw problems.badRequest(`The SCIM filter operator "${op}" is not supported.`);
  }
}

function clauseMatches(resource: Json, clause: Json): boolean {
  return Object.entries(clause).every(([attr, value]) => {
    if (Array.isArray(value)) {
      const [first, second, third] = value as unknown[];
      if (first === 'not') {
        if (second !== 'pr' && third === undefined) throw problems.badRequest('The SCIM filter does not parse.');
        return !compare(fieldOf(resource, attr), String(second), third);
      }
      if (first !== 'pr' && second === undefined) throw problems.badRequest('The SCIM filter does not parse.');
      return compare(fieldOf(resource, attr), String(first), second);
    }
    if (value && typeof value === 'object') {
      // Complex attribute: emails[type eq "work"].value co "@x"
      const items = fieldOf(resource, attr);
      const list = Array.isArray(items) ? items : items === undefined ? [] : [items];
      return list.some((item) => item && typeof item === 'object' && clauseMatches(item as Json, value as Json));
    }
    return false;
  });
}

/** True when the resource matches the SCIM filter; an unparsable filter is a 400, never a silent list-all. */
export function scimFilterMatches(resource: Json, filter: string | undefined): boolean {
  const text = (filter ?? '').trim();
  if (!text) return true;
  let parsed: unknown;
  try {
    parsed = new SCIMMY.Types.Filter(text);
  } catch {
    throw problems.badRequest('The SCIM filter does not parse.');
  }
  const clauses = Array.isArray(parsed) ? parsed : [];
  if (clauses.length === 0) throw problems.badRequest('The SCIM filter does not parse.');
  return clauses.some((c) => c && typeof c === 'object' && clauseMatches(resource, c as Json));
}

/** startIndex (1-based) / count pagination; count=0 returns totals only, as RFC 7644 requires. */
export function scimPage<T>(items: T[], startIndex: string | undefined, count: string | undefined):
  { items: T[]; totalResults: number; startIndex: number; itemsPerPage: number } {
  const intOf = (v: string | undefined, name: string): number | null => {
    if (v === undefined || v.trim() === '') return null;
    if (!/^-?\d+$/.test(v.trim())) throw problems.badRequest(`The SCIM ${name} must be an integer.`);
    return Number.parseInt(v.trim(), 10);
  };
  const start = Math.max(1, intOf(startIndex, 'startIndex') ?? 1);
  const parsed = intOf(count, 'count');
  const take = parsed === null ? items.length : Math.max(0, parsed); // no cap: pagination is unlimited
  const page = items.slice(start - 1, start - 1 + take);
  return { items: page, totalResults: items.length, startIndex: start, itemsPerPage: page.length };
}

export function scimSort<T extends Json>(items: T[], sortBy: string | undefined, sortOrder: string | undefined): T[] {
  const order = (sortOrder ?? 'ascending').toLowerCase();
  if (order !== 'ascending' && order !== 'descending') {
    throw problems.badRequest('The SCIM sortOrder must be ascending or descending.');
  }
  if (!sortBy) return items;
  const dir = order === 'descending' ? -1 : 1;
  const key = (v: unknown): string => (typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? ''));
  return [...items].sort((x, y) => key(fieldOf(x, sortBy)).localeCompare(key(fieldOf(y, sortBy))) * dir);
}

/** attributes / excludedAttributes projection; id and schemas always survive. */
export function scimProject(resource: Json, attributes: string | undefined, excluded: string | undefined): Json {
  const topOf = (s: string): string => {
    const t = s.trim().toLowerCase();
    // urn:...:enterprise:2.0:User:department and name.givenName keep their top attribute.
    if (t.startsWith(`${ENTERPRISE.toLowerCase()}:`)) return ENTERPRISE.toLowerCase();
    return t.split('.')[0] ?? t;
  };
  if (attributes) {
    const keep = new Set(['id', 'schemas', ...attributes.split(',').map(topOf).filter(Boolean)]);
    return Object.fromEntries(Object.entries(resource).filter(([k]) => keep.has(k.toLowerCase())));
  }
  if (excluded) {
    const drop = new Set(excluded.split(',').map(topOf).filter(Boolean));
    return Object.fromEntries(Object.entries(resource).filter(([k]) => !drop.has(k.toLowerCase())));
  }
  return resource;
}

/** Imposed secret fingerprint: sha256 of the sealed token, first 16 hex chars.
 * Shown in the Settings test so the admin proves WHICH token is stored; the
 * token itself is never returned. A configured expected fingerprint that does
 * not match fails the test (fingerprint_mismatch). */
export function scimSecretFingerprint(secret: string | null): string | null {
  if (!secret) return null;
  return createHash('sha256').update(secret).digest('hex').slice(0, 16);
}

/** Custom field mapping (Settings config.field_mapping: localAttr -> SCIM attr).
 * The admin maps a local attribute name onto the attribute the identity
 * provider sends (e.g. { title: "jobTitle" }); the mapped value is stored
 * under the local name and returned under it. Unknown/forbidden names and
 * secret-bearing keys are dropped, never stored. */
export function scimApplyFieldMapping(body: Json, mapping: unknown, attrs: Json): Json {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return attrs;
  const out: Json = { ...attrs };
  for (const [local, remote] of Object.entries(mapping as Json)) {
    if (typeof remote !== 'string') continue;
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(local) || !/^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(remote)) continue;
    if (RESERVED.has(local.toLowerCase()) || RESERVED.has(remote.toLowerCase())) continue;
    if (body[remote] !== undefined) out[local] = body[remote];
  }
  return out;
}

/** Weak etag over identity + last modification; changes exactly when the resource changes. */
export function scimEtag(id: unknown, updatedAt: unknown): string {
  const digest = createHash('sha256').update(`${String(id)}|${String(updatedAt ?? '')}`).digest('hex').slice(0, 32);
  return `W/"${digest}"`;
}

/** True when an If-Match / If-None-Match header value names this etag (weak
 * comparison, `*` matches any current representation). */
export function scimEtagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const norm = (v: string): string => v.trim().replace(/^W\//, '');
  return header.split(',').some((v) => norm(v) === '*' || norm(v) === norm(etag));
}
