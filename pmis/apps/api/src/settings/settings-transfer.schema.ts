import { z } from 'zod';

/**
 * Settings transfer (contract 0.15.2783, migration 2783). The bundle is a JSON document the database validates
 * (kind pmis-settings-bundle, version 1, at most 500 entries of a lower-case key and a value); the API only needs it to be an object.
 */
export const bundleSchema = z.record(z.string(), z.unknown());

/** POST /settings/transfer/preview body. */
export const settingsTransferPreviewSchema = z.object({ bundle: bundleSchema }).strict();

/** POST /settings/transfer/import body. The database requires the reason (3+ characters) and confirm true. */
export const settingsTransferImportSchema = z
  .object({ bundle: bundleSchema, reason: z.string().trim().min(3).max(1000), confirm: z.boolean() })
  .strict();
