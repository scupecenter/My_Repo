/**
 * Compatibility door: the signed-license implementation lives in
 * ../common/signed-license (activation 12424 moved it there so Settings,
 * sales-readiness and marketplace share one verifier). This module only
 * re-exports it for existing importers; there is no second implementation
 * and no server-file or environment vendor-key loader here — the vendor
 * key is entered and enabled in Settings > Data > Activation.
 */
export {
  canonicalJson,
  integrityManifestStatus,
  isEd25519PublicKeyPem,
  licenseFingerprintDecision,
  publicKeyFingerprint,
  SignedLicenseError,
  verifySignedLicense,
} from '../common/signed-license';
export type { SignedLicensePayload } from '../common/signed-license';
