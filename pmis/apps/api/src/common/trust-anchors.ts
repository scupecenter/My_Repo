/**
 * Trust anchors and integrity paths: operator/infrastructure values that
 * must never become admin-editable settings, because a settings writer who
 * could move the vendor public key, the integrity manifest or the code root
 * could make tampered code verify clean. loadConfig (the one environment
 * reader) parses them and app.factory installs them here at bootstrap, the
 * same pattern as host-allowlist; the pure license/integrity modules read
 * this state instead of the environment. Values are paths and a public key
 * only: no secret ever passes through here.
 */
export interface TrustAnchors {
  /** Vendor public key PEM (inline), when the operator supplies it directly. */
  vendorPublicKeyPem?: string;
  /** Path of the vendor public key file, when it is not the embedded one. */
  vendorPublicKeyPath?: string;
  /** Path of the integrity manifest status file (sales-readiness read). */
  integrityManifestStatusPath?: string;
  /** Installed code root override for code-integrity verification. */
  codeRoot?: string;
  /** Integrity public key path override. */
  integrityPublicKeyPath?: string;
  /** Integrity manifest path override. */
  integrityManifestPath?: string;
  /** Signed update descriptor left by an update attempt, when present. */
  updateDescriptorPath?: string;
  /** Absolute openssl binary override for Android signing-key generation. */
  opensslBin?: string;
  /** ARC-21 public trust bundle (parsed trust-bundle.json); public keys only. */
  trustBundle?: import('./release-trust').TrustBundle | null;
  /** Explicit development/test REPLACE bypass flag; ignored in production. */
  allowReplaceTrustDev?: boolean;
}

let anchors: TrustAnchors = {};

export function configureTrustAnchors(config: TrustAnchors): void {
  const clean = (v: string | undefined): string | undefined => (v && v.trim() !== '' ? v.trim() : undefined);
  anchors = {
    vendorPublicKeyPem: clean(config.vendorPublicKeyPem),
    vendorPublicKeyPath: clean(config.vendorPublicKeyPath),
    integrityManifestStatusPath: clean(config.integrityManifestStatusPath),
    codeRoot: clean(config.codeRoot),
    integrityPublicKeyPath: clean(config.integrityPublicKeyPath),
    integrityManifestPath: clean(config.integrityManifestPath),
    updateDescriptorPath: clean(config.updateDescriptorPath),
    opensslBin: clean(config.opensslBin),
    trustBundle: config.trustBundle ?? null,
    allowReplaceTrustDev: config.allowReplaceTrustDev === true,
  };
}

export function trustAnchors(): TrustAnchors {
  return anchors;
}
