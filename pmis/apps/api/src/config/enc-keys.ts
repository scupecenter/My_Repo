import { hkdfSync } from 'node:crypto';
import { parseEncKey } from '../common/totp';

/**
 * Key separation (B09): the integration secret key family, one owner.
 * Order is [active, ...read-only fallbacks]. The active key is the dedicated
 * INTEGRATION_ENC_KEY; while it is unset (development/test only -- production
 * refuses to start without it, see loadConfig) an HKDF domain-separated key
 * is derived from TOTP_ENC_KEY, never the TOTP key itself. Fallbacks
 * (derived, then the pre-fix TOTP key) exist only so rows written before the
 * separation still read. Null when a configured key is malformed.
 * NOTE: the HKDF label is a key-derivation constant; changing it would
 * orphan stored secrets.
 */
export function integrationEncKeys(totpEncKey: string, integrationEncKey?: string): Buffer[] | null {
  const totp = parseEncKey(totpEncKey);
  if (!totp) return null;
  const derived = Buffer.from(hkdfSync('sha256', totp, Buffer.alloc(0), 'pmis-external-integrations', 32));
  if (!integrationEncKey) return [derived, totp];
  const dedicated = parseEncKey(integrationEncKey);
  if (!dedicated) return null;
  return [dedicated, derived, totp];
}
