import type { KeyPurpose } from './key-rotation';
import { KeyProviderUnavailable, type KeyProviderKind } from './key-provider';

/**
 * The routed signing door every signing consumer outside the trust slice
 * calls (item 11): Excel template identity (excel_template) and verifiable
 * credentials (qr_label) today, any future purpose through the same door.
 * TrustConditionalService registers itself at startup (the same configure
 * pattern as configureExcelSigningSecret); consumers stay free of settings,
 * sealed-secret and transport knowledge. When no door is registered the
 * local signer runs exactly as before — registration is what makes an
 * imposed HSM/KMS/PKCS#11 provider reachable, and once registered an
 * imposed purpose never falls back to local signing (fail-closed).
 */
export interface RoutedSignature {
  signature: Buffer;
  provider: KeyProviderKind;
  key_version: number | null;
  kid: string | null;
}
export interface PurposeSigningDoor {
  sign(purpose: KeyPurpose, message: Buffer, localSign: () => { signature: Buffer; kid: string }): Promise<RoutedSignature>;
  verify(purpose: KeyPurpose, message: Buffer, signature: Buffer, keyVersion: number | null,
    localVerify: (message: Buffer, signature: Buffer) => boolean): Promise<{ valid: boolean; provider: KeyProviderKind; key_version: number | null }>;
}

let door: PurposeSigningDoor | null = null;

/** Called once by TrustConditionalService.onModuleInit; null only in tests. */
export function configurePurposeSigningDoor(next: PurposeSigningDoor | null): void {
  door = next;
}

export async function signForPurpose(
  purpose: KeyPurpose, message: Buffer, localSign: () => { signature: Buffer; kid: string },
): Promise<RoutedSignature> {
  if (!door) {
    const local = localSign();
    return { signature: local.signature, provider: 'local', key_version: null, kid: local.kid };
  }
  return door.sign(purpose, message, localSign);
}

export async function verifyForPurpose(
  purpose: KeyPurpose, message: Buffer, signature: Buffer, keyVersion: number | null,
  localVerify: (message: Buffer, signature: Buffer) => boolean,
): Promise<{ valid: boolean; provider: KeyProviderKind; key_version: number | null }> {
  if (!door) {
    // A provider-issued artefact presented to a process with no trust door
    // cannot be checked locally; refusing is the only honest verdict.
    if (keyVersion !== null) {
      throw new KeyProviderUnavailable(`Key provider for ${purpose} is not connected; verification stops.`);
    }
    return { valid: localVerify(message, signature), provider: 'local', key_version: null };
  }
  return door.verify(purpose, message, signature, keyVersion, localVerify);
}
