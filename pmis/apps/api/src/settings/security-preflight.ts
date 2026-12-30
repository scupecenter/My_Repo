import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { redactError } from './redaction';

/**
 * SET-05 security preflight (Master decision 806), run at startup and on
 * manager request: KEK presence + owner-only permissions, trust-bundle
 * integrity (the sealed-secret store answers and every stored envelope
 * parses with metadata), and a live encrypt/decrypt cycle under the KEK.
 * The report is metadata only — name, status, kek_version, detail — and
 * every failure detail passes through strict redaction, so a preflight
 * result can be audited and shown to a manager with zero leakage.
 */
export interface PreflightCheck {
  name: string;
  status: 'pass' | 'fail';
  kek_version: number | null;
  detail: string;
}

export interface PreflightReport {
  ok: boolean;
  checked_at: string;
  checks: PreflightCheck[];
}

export interface PreflightDeps {
  /** Absolute path of the KEK file, or null for vault-transit. */
  kekPath: string | null;
  /** Current KEK bytes for the cycle test, or null when unavailable. */
  loadKek: () => { key: Buffer; kek_version: number } | null;
  /** Trust-bundle integrity: stored secret envelopes parse; count only. */
  trustBundle: () => Promise<{ envelopes: number; unreadable: number }>;
  /** KEK held by an external transit provider: no local key to cycle. */
  externalKek?: boolean;
}

function check(name: string, ok: boolean, kekVersion: number | null, detail: string): PreflightCheck {
  return { name, status: ok ? 'pass' : 'fail', kek_version: kekVersion, detail: redactError(detail) };
}

export async function runSecurityPreflight(deps: PreflightDeps): Promise<PreflightReport> {
  const checks: PreflightCheck[] = [];

  // 1) KEK presence + permissions (0400 owner-only).
  let kekVersion: number | null = null;
  if (deps.kekPath) {
    try {
      const st = statSync(deps.kekPath);
      const mode = st.mode & 0o777;
      checks.push(check('kek_present', true, null, `KEK file present at ${deps.kekPath}.`));
      checks.push(check('kek_permissions', (mode & 0o077) === 0, null,
        (mode & 0o077) === 0
          ? `KEK file is owner-only (mode 0${mode.toString(8)}).`
          : `KEK file mode 0${mode.toString(8)} exposes group/other access; chmod 0400 required.`));
    } catch (e) {
      checks.push(check('kek_present', false, null, `KEK file missing: ${redactError(e)}`));
      checks.push(check('kek_permissions', false, null, 'KEK file missing; permissions cannot pass.'));
    }
  } else {
    checks.push(check('kek_present', true, null, 'KEK is held by the external transit provider; no local file.'));
    checks.push(check('kek_permissions', true, null, 'No local KEK file to permission-check.'));
  }

  // 2) Encrypt/decrypt cycle under the current KEK.
  try {
    const loaded = deps.loadKek();
    if ((!loaded || loaded.key.length !== 32) && deps.externalKek) {
      checks.push(check('encrypt_decrypt_cycle', true, null,
        'KEK cycle runs inside the external transit provider; no local key material exists to cycle.'));
    } else if (!loaded || loaded.key.length !== 32) {
      checks.push(check('encrypt_decrypt_cycle', false, null, 'Current KEK is unavailable; cycle cannot run.'));
    } else {
      kekVersion = loaded.kek_version;
      const probe = randomBytes(32);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', loaded.key, iv, { authTagLength: 16 });
      const ct = Buffer.concat([cipher.update(probe), cipher.final()]);
      const decipher = createDecipheriv('aes-256-gcm', loaded.key, iv, { authTagLength: 16 });
      decipher.setAuthTag(cipher.getAuthTag());
      const back = Buffer.concat([decipher.update(ct), decipher.final()]);
      const ok = back.equals(probe);
      checks.push(check('encrypt_decrypt_cycle', ok, kekVersion,
        ok ? 'AES-256-GCM encrypt/decrypt cycle verified under the current KEK.'
          : 'Encrypt/decrypt cycle mismatch under the current KEK.'));
    }
  } catch (e) {
    checks.push(check('encrypt_decrypt_cycle', false, kekVersion, `Cycle failed: ${redactError(e)}`));
  }

  // 3) Trust-bundle integrity: every stored envelope parses (metadata only).
  try {
    const bundle = await deps.trustBundle();
    checks.push(check('trust_bundle_integrity', bundle.unreadable === 0, kekVersion,
      bundle.unreadable === 0
        ? `${bundle.envelopes} stored secret envelope(s) parse cleanly.`
        : `${bundle.unreadable} of ${bundle.envelopes} stored secret envelope(s) are unreadable.`));
  } catch (e) {
    checks.push(check('trust_bundle_integrity', false, kekVersion, `Trust bundle check failed: ${redactError(e)}`));
  }

  // 4) ARC-12 recovery link: stored envelopes with no KEK present mean a
  // database restore alone cannot restore secrets; fail closed here so
  // the restore drill and the health screen name it before acceptance.
  const kekPresent = checks.find((c) => c.name === 'kek_present')?.status === 'pass';
  const bundleCheck = checks.find((c) => c.name === 'trust_bundle_integrity');
  const envelopesStored = bundleCheck !== undefined
    && !/^0 stored/.test(bundleCheck.detail);
  checks.push(check('restore_kek_link', kekPresent || !envelopesStored, kekVersion,
    kekPresent
      ? 'KEK is present outside the database; restored envelopes can unwrap after an ARC-12 restore.'
      : envelopesStored
        ? 'Stored secret envelopes exist but the KEK is missing; an ARC-12 restore stays blocked until the KEK is restored outside the database backup.'
        : 'No stored secret envelopes; nothing for a restore to unwrap yet.'));

  return { ok: checks.every((c) => c.status === 'pass'), checked_at: new Date().toISOString(), checks };
}

/** Fingerprint helper for audit metadata: hash prefix, never material. */
export function kekFingerprint(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** Read a KEK file's current version key (versioned JSON or single key). */
export function readCurrentKek(path: string): { key: Buffer; kek_version: number } | null {
  try {
    const text = readFileSync(path, 'utf8').trim();
    if (text.startsWith('{')) {
      const parsed = JSON.parse(text) as { current_version?: number; keys?: Record<string, string> };
      const versions = Object.keys(parsed.keys ?? {}).map(Number).filter((v) => Number.isInteger(v));
      if (!versions.length) return null;
      const current = parsed.current_version && versions.includes(parsed.current_version)
        ? parsed.current_version : Math.max(...versions);
      const raw = parsed.keys![String(current)]!;
      const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
      return key.length === 32 ? { key, kek_version: current } : null;
    }
    const key = /^[0-9a-fA-F]{64}$/.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
    return key.length === 32 ? { key, kek_version: 1 } : null;
  } catch {
    return null;
  }
}
