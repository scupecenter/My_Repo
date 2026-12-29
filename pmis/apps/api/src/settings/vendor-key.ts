import { createPublicKey } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import type { AppConfig } from '../config/config';
import { decryptSecret, parseEncKey } from '../common/totp';
import type { DbDoorService } from '../platform/db-door';
import { publicKeyFingerprint } from '../sales-readiness/signed-license';

/**
 * The one vendor public key, in the exact stored format the Activation
 * settings write and read (`license.vendor_key`, activation migration
 * 12424): `{ enabled, public_key_enc }`, where `public_key_enc` is the
 * Ed25519 PEM sealed with AAD `license:vendor_key`; a legacy plain
 * `public_key_pem` row still reads, exactly as Activation reads it.
 * This carrier never seals a secret of its own and never stores a second
 * vendor key: it only unseals that one key to verify vendor signatures
 * (marketplace packages, the signed remote catalog and the signed update
 * feed). Absent, disabled, wiped, placeholder or fingerprint-mismatched
 * refuses fail-closed (null); the existence guard keeps readers safe
 * before the activation settings door lands.
 */
export async function readVendorKeyPem(
  door: DbDoorService,
  config: AppConfig | undefined,
): Promise<string | null> {
  const doorRows = await door.queryRows<{ ok: boolean }[]>`
    SELECT to_regprocedure('public.activation_setting_json(text)') IS NOT NULL AS ok`;
  if (!doorRows[0]?.ok) return null;
  const rows = await door.queryRows<
    { j: { value?: { enabled?: unknown; public_key_enc?: unknown; public_key_pem?: unknown } } }[]>(
    Prisma.sql`SELECT activation_setting_json('license.vendor_key'::text) AS j`);
  const value = rows[0]?.j?.value;
  if (value?.enabled !== true) return null;
  let pem = '';
  const enc = typeof value.public_key_enc === 'string' ? value.public_key_enc : '';
  if (enc) {
    const key = config ? parseEncKey(config.totpEncKey) : null;
    if (!key) return null;
    try { pem = decryptSecret(key, 'license:vendor_key', enc).toString('utf8').trim(); }
    catch { return null; }
  } else if (typeof value.public_key_pem === 'string') {
    pem = value.public_key_pem.trim();
  }
  if (!pem || pem.includes('PRIVATE KEY') || pem.includes('REPLACE_WITH')) return null;
  try {
    if (createPublicKey(pem).asymmetricKeyType !== 'ed25519') return null;
  } catch { return null; }
  const trustDoor = await door.queryRows<{ ok: boolean }[]>`
    SELECT to_regprocedure('public.sales_update_trust_settings_state()') IS NOT NULL AS ok`;
  if (trustDoor[0]?.ok) {
    const trust = await door.queryRows<
      { j: { settings?: { trusted_key_fingerprint?: unknown } } }[]>`
      SELECT sales_update_trust_settings_state() AS j`;
    const trusted = typeof trust[0]?.j?.settings?.trusted_key_fingerprint === 'string'
      ? trust[0].j.settings.trusted_key_fingerprint.trim().toLowerCase() : '';
    if (trusted && trusted !== publicKeyFingerprint(pem)) return null;
  }
  return pem;
}
