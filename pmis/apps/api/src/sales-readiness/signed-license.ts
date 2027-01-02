/**
 * Vendor-signed license (migration 9968, protection item 1). The license document is
 * { payload, signature } where signature is base64 Ed25519 over the canonical JSON of payload,
 * verified offline against the vendor public key entered on the Trust settings
 * screen (configureVendorPublicKeys, sealed server-side), else the embedded
 * tools/install/trusted-update-key.pub shipped with the release. No environment
 * variable is read. The private key stays offline with the vendor and never
 * reaches an installation. While no vendor key is entered every import is refused (fail
 * closed for new entitlements, never a kill-switch for existing use). Forged or unsigned
 * documents are refused here before anything reaches the database.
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
