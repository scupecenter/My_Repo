# File protection item 7 — marketplace package upload screen (2026-12-16)

- Settings > Screens > Marketplace approvals: a release is now recorded only by uploading its package
  (multipart `file` + `meta` JSON to `POST /settings/marketplace/releases/package`, System Admin); the
  fingerprint/scan inputs are gone, the server-derived verdict and fingerprint are shown, and each
  release has a re-scan action (`POST /settings/marketplace/releases/:id/rescan`, reason, audited).
- Full metadata on the form: card, version, compatibility range, Arabic/English changelog, dependencies,
  conflicts and the rollback settings snapshot. Arabic/English strings.
- Contract: `MarketplaceReleaseInput` no longer carries fingerprint/scan fields. Mock handlers mirror
  the server (self-attested scan and metadata-only refused, infected package refused, re-scan of a
  release with no stored package refused).
- Test: `MarketplaceApprovals.test.tsx` (package upload read back with the server fingerprint, re-scan,
  refusals, Arabic).
