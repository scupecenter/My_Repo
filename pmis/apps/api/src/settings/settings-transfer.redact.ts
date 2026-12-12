import { createHash } from 'node:crypto';

/**
 * C1-11 (migration 10302): the full settings export/import (E3). Secrets are redacted on export and never
 * applied from a redacted placeholder on import — a secret is re-entered by hand or the key is skipped.
 */

export const TRANSFER_SCHEMA_VERSION = 1;
export const TRANSFER_REDACTED = '__REDACTED__';
export const TRANSFER_COUNTDOWN_SECONDS = 10;
export const TRANSFER_PREVIEW_TTL_SECONDS = 600;

/** A key that holds a secret (checked on the key only, never on the value). */
const SECRET_KEY = /secret|password|passwd|token|api[_-]?key|apikey|private[_-]?key|client[_-]?secret|webhook[_-]?secret|smtp[_-]?pass|access[_-]?key|signing[_-]?key/i;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

export function isRedactedPlaceholder(value: unknown): boolean {
  return value === TRANSFER_REDACTED;
}

/** The exported value of one key: a secret becomes the placeholder, everything else passes through. */
export function redactTransferValue(key: string, value: unknown): unknown {
  return isSecretKey(key) ? TRANSFER_REDACTED : value;
}

export type TransferScope = 'global' | 'system' | 'project' | 'user';

export interface TransferEntry {
  key: string;
  value: unknown;
  scope: TransferScope;
  scope_project?: string | null;
  scope_user?: string | null;
}

export interface TransferFile {
  schema_version: number;
  exported_at: string;
  exported_by: string | null;
  settings: TransferEntry[];
  excluded_device_rows: number;
}

export function buildTransferFile(entries: TransferEntry[], actorId: string | null, excludedDeviceRows: number, now: Date = new Date()): TransferFile {
  return {
    schema_version: TRANSFER_SCHEMA_VERSION,
    exported_at: now.toISOString(),
    exported_by: actorId,
    settings: entries.map((e) => ({ ...e, value: redactTransferValue(e.key, e.value) })),
    excluded_device_rows: excludedDeviceRows,
  };
}

export type JsonKind = 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object';

export function jsonKind(value: unknown): JsonKind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value as JsonKind;
}

export interface TransferRejection { key: string; reason: string }
export interface TransferChange { key: string; scope: TransferScope; scope_project?: string | null; scope_user?: string | null; before: unknown; after: unknown }

/**
 * The dry-run of an import file against the keys the system knows. A key is rejected when it is unknown, when
 * it carries the redacted placeholder for a secret, or when its value is of another shape than the current one
 * (a number where an object sits is never a settings change). Nothing is written here.
 */
export function validateTransferEntries(
  entries: TransferEntry[],
  /** The keys the system knows, by key (the global value when one exists, else a scoped one). */
  known: Map<string, unknown>,
): { to_apply: TransferChange[]; rejected: TransferRejection[] } {
  const to_apply: TransferChange[] = [];
  const rejected: TransferRejection[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const id = `${e.scope}:${e.key}:${e.scope_project ?? ''}:${e.scope_user ?? ''}`;
    if (seen.has(id)) { rejected.push({ key: e.key, reason: 'The key appears twice in the file.' }); continue; }
    seen.add(id);
    if (e.scope === 'project' && !e.scope_project) { rejected.push({ key: e.key, reason: 'A project-scoped setting needs its project.' }); continue; }
    if (e.scope === 'user' && !e.scope_user) { rejected.push({ key: e.key, reason: 'A user-scoped setting needs its user.' }); continue; }
    if (!known.has(e.key)) { rejected.push({ key: e.key, reason: 'Unknown setting: the system has no such key.' }); continue; }
    if (isSecretKey(e.key) && isRedactedPlaceholder(e.value)) { rejected.push({ key: e.key, reason: 'The secret was redacted on export; re-enter it by hand or leave the key out.' }); continue; }
    const current = known.get(e.key);
    if (current !== undefined && current !== null && jsonKind(current) !== jsonKind(e.value)) {
      rejected.push({ key: e.key, reason: `The value must stay a ${jsonKind(current)}; the file holds a ${jsonKind(e.value)}.` });
      continue;
    }
    if (JSON.stringify(current ?? null) === JSON.stringify(e.value ?? null)) continue; // no difference: nothing to apply
    to_apply.push({ key: e.key, scope: e.scope, scope_project: e.scope_project ?? null, scope_user: e.scope_user ?? null, before: current ?? null, after: e.value });
  }
  return { to_apply, rejected };
}

/** The hash of the canonical dry-run, so the apply step can prove it applies exactly what was validated. */
export function transferPreviewHash(toApply: TransferChange[], rejected: TransferRejection[]): string {
  return createHash('sha256').update(JSON.stringify({ to_apply: toApply, rejected })).digest('hex');
}

/** Seconds left of the countdown before an import may be applied (never below zero). */
export function transferCountdownRemaining(validatedAt: Date | string, now: Date = new Date()): number {
  const at = validatedAt instanceof Date ? validatedAt : new Date(validatedAt);
  return Math.max(0, TRANSFER_COUNTDOWN_SECONDS - Math.floor((now.getTime() - at.getTime()) / 1000));
}
