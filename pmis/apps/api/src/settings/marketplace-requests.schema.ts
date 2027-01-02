import { z } from 'zod';

/** FT-32 PART 2 (contract 0.15.5073): bodies of the App Marketplace approval workflow. The doors in SQL check everything again. */
export const marketplaceRequestPostSchema = z.object({
  card_key: z.string().regex(/^[a-z]+:[a-z0-9_.-]{1,79}$/),
  action: z.enum(['install', 'remove', 'suspend', 'resume', 'rollback']),
  note: z.string().max(300).nullish(),
  release_id: z.string().uuid().nullish(),
}).strict();

export const marketplaceWithdrawSchema = z.object({ reason: z.string().min(3).max(1000).nullish() }).strict();

export const marketplaceDecideSchema = z.object({
  approve: z.boolean(),
  reason: z.string().min(3).max(1000),
}).strict();

export const marketplaceReleasePostSchema = z.object({
  card_key: z.string().regex(/^[a-z]+:[a-z0-9_.-]{1,79}$/),
  version: z.string().min(1).max(40),
  compat_min: z.string().regex(/^0\.15\.[0-9]+$/).nullish(),
  compat_max: z.string().regex(/^0\.15\.[0-9]+$/).nullish(),
  changelog_en: z.string().max(1000).nullish(),
  changelog_ar: z.string().max(1000).nullish(),
  // Item 7: no scan_status/scan_result/scanned_at/fingerprint from the client. The package itself is
  // uploaded (multipart field `file`), hashed and scanned by the server; the verdict is derived, and a
  // body that still carries the old self-attested fields is refused by .strict() below.
  depends_on: z.array(z.string()).max(50).nullish(),
  conflicts: z.array(z.string()).max(50).nullish(),
  settings_snapshot: z.record(z.string(), z.unknown()).nullish(),
  reason: z.string().min(3).max(1000),
}).strict();

export const marketplaceReleaseRescanSchema = z.object({
  reason: z.string().min(3).max(1000),
}).strict();

export const marketplaceReleaseEnabledSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().min(3).max(1000),
}).strict();

export const marketplaceApprovalsPutSchema = z.object({
  request_ttl_days: z.number().int().min(1).max(365),
  alerts: z.boolean(),
  retention_days: z.number().int().min(30).max(3650),
  reason: z.string().min(3).max(1000),
}).strict();
