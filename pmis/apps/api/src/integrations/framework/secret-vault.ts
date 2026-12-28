import { decryptSecret, encryptSecret, parseEncKey } from '../../common/totp';
import { integrationEncKeys } from '../../config/enc-keys';
import type { MasterKeys } from '../../config/file-crypto';

/**
 * Generic integration secret vault (migration 9991).
 *
 * One envelope for every connector secret and OAuth token:
 * `v2:<keyId>:v1:<base64url(iv|tag|ciphertext)>` — AES-256-GCM (the existing
 * encryptSecret), the connection key as authenticated data, so a ciphertext
 * copied to another connection does not decrypt. The key ring is the master
 * key ring the deployment already configures (FILE_ENC_KEY active +
 * FILE_ENC_OLD_KEYS kept while rotating): new writes always use the active
 * key, reads accept any key still in the ring, and rotateEnvelope rewraps a
 * stored secret under the active key without the admin re-entering it.
 * Legacy `v1:` envelopes (the ext_integration_settings format, TOTP key) stay
 * readable when a legacy key is supplied, so existing connector secrets can
 * be adopted and then rotated into the vault.
 */
export interface Vault {
  readonly activeKeyId: string;
  encrypt(connectionKey: string, plaintext: string): string;
  decrypt(connectionKey: string, envelope: string): string;
  /** True when the envelope is not under the active key and should be rewrapped. */
  needsRotation(envelope: string): boolean;
  /** Decrypt + re-encrypt under the active key. Throws on a wrong/unknown key. */
  rotate(connectionKey: string, envelope: string): string;
}

const KEY_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export function makeVault(keys: MasterKeys, legacyKey?: Buffer | Buffer[] | null): Vault {
  const active = keys.keys.get(keys.activeId);
  if (!active) throw new Error('The active integration secret key is not configured.');
  const aad = (connectionKey: string) => `intfw:${connectionKey}`;
  const encrypt = (connectionKey: string, plaintext: string): string =>
    `v2:${keys.activeId}:${encryptSecret(active, aad(connectionKey), Buffer.from(plaintext, 'utf8'))}`;
  const decrypt = (connectionKey: string, envelope: string): string => {
    if (envelope.startsWith('v2:')) {
      const rest = envelope.slice(3);
      const i = rest.indexOf(':');
      const keyId = i > 0 ? rest.slice(0, i) : '';
      const key = KEY_ID_RE.test(keyId) ? keys.keys.get(keyId) : undefined;
      if (!key) throw new Error('unknown integration secret key id');
      return decryptSecret(key, aad(connectionKey), rest.slice(i + 1)).toString('utf8');
    }
    if (envelope.startsWith('v1:') && legacyKey) {
      // Legacy ext secret: AAD was `ext:<kind>`; the connection key carries the kind.
      // Every read-only legacy key is tried (dedicated, derived, pre-fix TOTP),
      // so a secret written under any of them stays readable through the one vault.
      const candidates = Array.isArray(legacyKey) ? legacyKey : [legacyKey];
      let lastError: unknown = null;
      for (const candidate of candidates) {
        try { return decryptSecret(candidate, `ext:${connectionKey}`, envelope).toString('utf8'); }
        catch (e) { lastError = e; }
      }
      throw lastError instanceof Error ? lastError : new Error('unknown integration secret envelope');
    }
    throw new Error('unknown integration secret envelope');
  };
  return {
    activeKeyId: keys.activeId,
    encrypt,
    decrypt,
    needsRotation: (envelope) => !envelope.startsWith(`v2:${keys.activeId}:`),
    rotate: (connectionKey, envelope) => encrypt(connectionKey, decrypt(connectionKey, envelope)),
  };
}

/**
 * The one vault construction for the whole system: the FILE_ENC master ring
 * seals every new secret, and the integration key family (dedicated
 * INTEGRATION_ENC_KEY first, then the derived and pre-fix read-only keys)
 * reads legacy v1 envelopes. No call site builds its own vault or passes the
 * raw TOTP key as the legacy key.
 */
export function vaultForConfig(config: {
  fileEnc: MasterKeys;
  totpEncKey: string;
  integrationEncKey?: string;
}): Vault {
  const legacy = integrationEncKeys(config.totpEncKey, config.integrationEncKey);
  if (!legacy) throw new Error('vault: malformed encryption key configuration');
  return makeVault(config.fileEnc, legacy);
}
