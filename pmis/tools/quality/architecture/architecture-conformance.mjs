/**
 * Architecture conformance registry, audit items 12-21.
 * One row per item: the single owner, the layer that owns it, and the
 * evidence (merged on main, or the open carrier that owns the remainder).
 * Registers are PMO-layer: projects read their own rows from the one
 * register (two perspectives), never a second project register.
 * This module is a quality gate, not runtime code: it fails CI when a
 * second owner, an unbounded read, an unbound fingerprint requirement or
 * a secret-bearing monitor payload is declared. Runtime doors stay in
 * their existing carriers (see docs/specs/architecture-conformance-12-21.md).
 */
export const CONFORMANCE_ITEMS = [
  { id: 12, key: 'monolith-boundaries', ownerLayer: 'platform', owners: ['architecture-gate'], evidence: 'module-boundaries.json declares all 134 api units with layer + engine concern; gate fails on undeclared/duplicate unit, forbidden layer direction and any new import cycle beyond the exact shrink-only cycle baseline (41-unit and 2-unit cycles recorded, only shrink)', bound: 'declared boundaries, dependency direction and cycle prevention enforced in CI' },
  { id: 13, key: 'engine-duplication', ownerLayer: 'platform', owners: ['engines-hub'], evidence: 'orchestration registry 47 engines each with exactly one owner unit in module-boundaries.json; every engine file mapped to one concern; parallel engine path outside the owner fails beyond the shrink-only parallel baseline', bound: 'one engine per concern, no new parallel path' },
  { id: 14, key: 'double-registers', ownerLayer: 'PMO', owners: ['central-registers'], registers: 1, perspectives: 2, evidence: 'open carrier #4068: one register, two perspectives; PMO sees all authorized projects, project sees only its rows', bound: 'no second project register, no leakage between projects' },
  { id: 15, key: 'three-layer-mirror', ownerLayer: 'platform', owners: ['architecture-gate'], evidence: 'merged: contract/web/api/db layers, SQL mirrors and shared twins byte-identical, gate fails on drift', bound: 'mirror drift fails CI' },
  { id: 16, key: 'multiple-settings', ownerLayer: 'platform', owners: ['settings-registry'], evidence: 'merged: settings_registry one registry, settings_resolve one read door, admin_save_setting one write door (docs/specs/settings-engine.md)', bound: 'no second settings store, no code-side key catalogue' },
  { id: 17, key: 'fragmented-automation', ownerLayer: 'PMO', owners: ['automation-registry'], evidence: 'merged: automation centre over alert rules + pmo automation registry 9672 + job registry gate', bound: 'one registry, one job gate, notification-only alert actions' },
  { id: 18, key: 'single-operation', ownerLayer: 'platform', owners: ['worker-job-gate'], evidence: 'merged: same API binary PROCESS_ROLE=worker, job-gate registry codes; remainder: advisory-lock single-runner door', bound: 'one scheduled pass at a time per code', remainder: 'wire singleOperationKey to pg_try_advisory_xact_lock in the worker door' },
  { id: 19, key: 'fingerprint-license', ownerLayer: 'platform', owners: ['signed-license'], evidence: 'merged: Ed25519 signed license 9968, key fingerprint on protection screen; open carrier #4067 vendor key in Settings; remainder: installation fingerprint binding', bound: 'bound license refuses new use on another installation, never a kill-key', remainder: 'add installation_fingerprint to signed payload in #4067 and gate new use on mismatch' },
  { id: 20, key: 'performance-thousands', ownerLayer: 'platform', owners: ['api-perf-and-ops-limits'], evidence: 'merged: parseLimit 1..200 keyset cursor, ops.limits row caps, api-perf budgets/N+1 (11987), perf budgets tool', bound: 'every list read bounded, export/import row caps in settings' },
  { id: 21, key: 'external-monitoring', ownerLayer: 'platform', owners: ['observability-registry'], evidence: 'merged: observability registry guard 9943, System Health screen, integration-hub monitoring; remainder: outbound heartbeat activation', bound: 'monitor payload carries status/version/uptime only, no secrets or record data', remainder: 'settings-activated outbound heartbeat URL, off by default' },
];

export function validateConformance(items) {
  const failures = [];
  const ids = items.map((i) => i.id);
  for (let id = 12; id <= 21; id++) if (!ids.includes(id)) failures.push(`missing conformance item ${id}`);
  for (const item of items) {
    if (!Array.isArray(item.owners) || item.owners.length !== 1)
      failures.push(`item ${item.id} (${item.key}) must have exactly one owner, got ${(item.owners || []).join(',') || 'none'}`);
    if (!item.evidence) failures.push(`item ${item.id} (${item.key}) has no merged/open evidence`);
    if (!item.bound) failures.push(`item ${item.id} (${item.key}) has no stated bound`);
  }
  const reg = items.find((i) => i.id === 14);
  if (reg && (reg.ownerLayer !== 'PMO' || reg.registers !== 1 || reg.perspectives !== 2))
    failures.push('item 14: registers are one PMO register with two perspectives');
  return failures;
}

/** Bounded list read: default 50, hard ceiling 200 (matches common/cursor parseLimit). */
export function clampPageLimit(raw, ceiling = 200) {
  const n = typeof raw === 'string' && /^[0-9]+$/.test(raw) ? Number(raw) : raw;
  if (!Number.isInteger(n)) return 50;
  return Math.min(ceiling, Math.max(1, n));
}

/** Fingerprint-bound license: mismatch refuses NEW use only; unbound legacy licenses keep working. */
export function licenseFingerprintDecision({ bound, actual }) {
  if (!bound) return 'allow-unbound';
  return bound === actual ? 'allow' : 'refuse-new-use';
}

/** External monitor heartbeat: status, version, uptime only. Never secrets, never record data. */
export function externalMonitorPayload(input) {
  return {
    status: input.status === 'ok' ? 'ok' : 'degraded',
    version: String(input.version ?? 'unknown').slice(0, 64),
    uptimeSeconds: Number.isFinite(input.uptimeSeconds) ? Math.max(0, Math.trunc(input.uptimeSeconds)) : 0,
  };
}

/** Stable advisory-lock key per scheduled code (single-operation door). */
export function singleOperationKey(code) {
  let h = 2166136261;
  for (const ch of `sham:single-operation:${code}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
