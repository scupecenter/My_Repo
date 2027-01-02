import { createHmac, timingSafeEqual } from 'node:crypto';
import { signForPurpose, verifyForPurpose } from '../trust/signing-consumer';
import { signPack } from './automation-suite.rules';

/**
 * Compliance-pack report seal (item 11, purpose report_seal): when an
 * HSM/KMS/PKCS#11 provider is imposed the pack hash is signed inside the
 * provider and the stored signature names provider, kid and key_version
 * (v2); otherwise the local HMAC seal is stored exactly as before. A
 * provider failure refuses the pack instead of sealing locally
 * (fail-closed), and a v2 seal verifies only through the provider door.
 */
const packMessage = (sha256: string, signer: string): Buffer =>
  Buffer.from(`report_seal|${sha256}|${signer}`, 'utf8');

export async function signPackRouted(secret: string, sha256: string, signer: string): Promise<string> {
  const r = await signForPurpose('report_seal', packMessage(sha256, signer), () => ({
    signature: Buffer.from(signPack(secret, sha256, signer), 'hex'), kid: 'local',
  }));
  if (r.provider === 'local') return signPack(secret, sha256, signer);
  const kid = (r.kid ?? 'provider').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 128);
  return `v2.${r.provider}.${kid}.${r.key_version ?? 1}.${r.signature.toString('base64url')}`;
}

export async function verifyPackRouted(
  secret: string, sha256: string, signer: string, signature: string,
): Promise<boolean> {
  const parts = signature.split('.');
  if (parts[0] !== 'v2') {
    const expected = Buffer.from(signPack(secret, sha256, signer), 'hex');
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
  const version = Number(parts[3] ?? '');
  if (parts.length !== 5 || !parts[1] || !parts[2] || !Number.isInteger(version) || version < 1 || !parts[4]) {
    return false;
  }
  let given: Buffer;
  try { given = Buffer.from(parts[4], 'base64url'); } catch { return false; }
  if (given.length === 0) return false;
  try {
    const verdict = await verifyForPurpose('report_seal', packMessage(sha256, signer), given, version,
      (message, sig) => {
        const expected = createHmac('sha256', secret).update(message).digest();
        return sig.length === expected.length && timingSafeEqual(sig, expected);
      });
    return verdict.valid;
  } catch { return false; }
}
