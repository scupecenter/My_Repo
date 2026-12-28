import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';
import { signForPurpose, verifyForPurpose } from '../trust/signing-consumer';

/**
 * Cryptographic template identity (item 4, Ahmed 2026-12-16). The hidden `_tpl` sheet used to carry a
 * plain fingerprint anyone could edit: template id, version and header checksum were claims, not proof.
 * Every issued template now also carries an HMAC-SHA256 signature over its identity — template (project
 * scope: register/stream), source, version, header checksum, field-set hash, the exact sheet set,
 * issuer and issue time — and the import engine verifies it before a single row is read. Editing the
 * hidden sheet, swapping a sheet, or reusing the identity of another template breaks the signature.
 *
 * Key: the dedicated EXCEL_SIGNING_KEY infrastructure secret when the installer sets one (parsed by
 * loadConfig, installed at bootstrap); otherwise a key derived with HKDF from the already-required
 * server context secret (domain-separated, never the raw key). Rotation: EXCEL_SIGNING_OLD_KEYS
 * (comma-separated) are verify-only, and the derived key stays verify-only
 * after a dedicated key is introduced, so templates issued before rotation keep verifying.
 * Key: a dedicated signing key entered on the Trust settings screen and sealed
 * server-side (configureExcelSigningKeys), otherwise a key derived with HKDF from
 * the platform context key handed in by the app factory. No environment variable
 * is read here. Rotation: sealed verify-only old keys, and the derived key stays
 * verify-only after a dedicated key is introduced.
 */
export interface TemplateIdentity {
  template_id: string;
  version: number;
  kind: string;
  /** Project scope of the template: its register, stream, or module. */
  project_scope: string;
  /** Where the template was issued from (the template engine surface). */
  source: string;
  header_checksum: string;
  field_set_hash: string;
  /** The exact sheet names of the issued workbook, in order. */
  sheets: string[];
  /** Per-part header checksums (`sheet=checksum`), for multi-sheet templates. */
  parts?: string[];
  issued_by: string;
  issued_at: string;
  prefilled: boolean;
}

type IdentityStatus = 'valid' | 'legacy_unsigned' | 'invalid' | 'missing';

export interface IdentityVerdict {
  status: IdentityStatus;
  detail: string;
  key_id?: string;
}

const SALT = 'excel-template-identity';
const INFO = 'hmac-sha256-v1';

function derive(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

function keyId(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

interface KeyEntry { id: string; key: Buffer }

let dedicatedKey: string | undefined;
let oldKeys: string[] = [];

/** Sealed dedicated/old signing keys from Settings > Security > Trust (write-only
 * on the screen, decrypted server-side only). Passing undefined clears them. */
export function configureExcelSigningKeys(keys: { current?: string; old?: string[] } | undefined): void {
  dedicatedKey = keys?.current && keys.current.trim() !== '' ? keys.current.trim() : undefined;
  oldKeys = (keys?.old ?? []).map((k) => k.trim()).filter((k) => k !== '').slice(0, 20);
}

function signingKey(): KeyEntry {
  const secret = dedicatedKey ?? configuredDedicatedKey ?? serverSecret();
  const key = derive(secret);
  return { id: keyId(key), key };
}

let configuredSecret: string | undefined;
let configuredDedicatedKey: string | undefined;
let configuredOldKeys: string[] = [];

/**
 * The app factory hands the loaded configuration's context key here at startup: the configuration is
 * the one source of the server secret (the installer writes it to the env file loadConfig reads, and
 * the tests build the same configuration in process), so signing never depends on the process env
 * having been populated separately from the configuration the app actually runs with.
 */
export function configureExcelSigningSecret(
  secret: string | undefined,
  dedicated?: { key?: string; oldKeys?: string[] },
): void {
  configuredSecret = secret && secret.trim() !== '' ? secret.trim() : undefined;
  configuredDedicatedKey =
    dedicated?.key && dedicated.key.trim() !== '' ? dedicated.key.trim() : undefined;
  configuredOldKeys = (dedicated?.oldKeys ?? []).map((k) => k.trim()).filter(Boolean);
}

function serverSecret(): string {
  if (configuredSecret) return configuredSecret;
  // Key separation: FILE_ENC_KEY encrypts stored files and never signs
  // template identities, not even as a fallback.
  throw new Error('No server secret is configured to sign template identities (EXCEL_SIGNING_KEY or the context key).');
}

/** Every key a signature may verify under: the current signing key first, then verify-only old keys. */
function verifyKeys(): KeyEntry[] {
  const out: KeyEntry[] = [signingKey()];
  for (const s of [...oldKeys, ...configuredOldKeys]) { const key = derive(s); out.push({ id: keyId(key), key }); }
  // Templates signed with the derived key before a dedicated key existed keep verifying.
  if (dedicatedKey || configuredDedicatedKey) {
    try { const key = derive(serverSecret()); out.push({ id: keyId(key), key }); } catch { /* no fallback secret */ }
  }
  return out.filter((e, i) => out.findIndex((x) => x.id === e.id) === i);
}

/** Stable canonical form: sorted keys, sheets in issued order, no whitespace ambiguity. */
function canonicalIdentity(id: TemplateIdentity): string {
  const ordered: Record<string, unknown> = {
    field_set_hash: id.field_set_hash,
    header_checksum: id.header_checksum,
    issued_at: id.issued_at,
    issued_by: id.issued_by,
    kind: id.kind,
    parts: id.parts ?? [],
    prefilled: id.prefilled,
    project_scope: id.project_scope,
    sheets: id.sheets,
    source: id.source,
    template_id: id.template_id,
    version: id.version,
  };
  return JSON.stringify(ordered);
}

/** Signs an issued template identity. Returns the `_tpl` rows to write beside the plain identity. */
export function signTemplateIdentity(id: TemplateIdentity): [string, string][] {
  const { id: kid, key } = signingKey();
  const mac = createHmac('sha256', key).update(canonicalIdentity(id), 'utf8').digest('base64url');
  return [
    ['identity_source', id.source],
    ['identity_project_scope', id.project_scope],
    ['identity_sheets', id.sheets.join('|')],
    ['identity_parts', (id.parts ?? []).join('|')],
    ['identity_key_id', kid],
    ['identity_signature', `v1.${kid}.${mac}`],
  ];
}

/**
 * Routed issuance (item 11, purpose excel_template): when an HSM/KMS/PKCS#11
 * provider is imposed the identity is signed inside the provider and carries
 * a v2 signature naming the signing key_version; otherwise the local v1
 * HMAC above is issued exactly as before. A provider failure refuses the
 * template download instead of silently signing locally (fail-closed).
 */
export async function signTemplateIdentityRouted(id: TemplateIdentity): Promise<[string, string][]> {
  const canonical = canonicalIdentity(id);
  const r = await signForPurpose('excel_template', Buffer.from(canonical, 'utf8'), () => {
    const { id: kid, key } = signingKey();
    return { signature: createHmac('sha256', key).update(canonical, 'utf8').digest(), kid };
  });
  if (r.provider === 'local') return signTemplateIdentity(id);
  const kid = (r.kid ?? 'provider').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 128);
  const version = r.key_version ?? 1;
  return [
    ['identity_source', id.source],
    ['identity_project_scope', id.project_scope],
    ['identity_sheets', id.sheets.join('|')],
    ['identity_parts', (id.parts ?? []).join('|')],
    ['identity_key_id', kid],
    ['identity_key_version', String(version)],
    ['identity_provider', r.provider],
    ['identity_signature', `v2.${kid}.${version}.${r.signature.toString('base64url')}`],
  ];
}

/** Rebuilds the claimed identity from the hidden sheet rows an upload carries. */
function identityFromKv(kv: Map<string, string>): TemplateIdentity | null {
  const templateId = kv.get('template_id') ?? '';
  const version = Number(kv.get('version') ?? '');
  if (!templateId || !Number.isInteger(version) || version < 1) return null;
  return {
    template_id: templateId,
    version,
    kind: kv.get('kind') ?? '',
    project_scope: kv.get('identity_project_scope') ?? kv.get('register_key') ?? kv.get('stream') ?? '',
    source: kv.get('identity_source') ?? '',
    header_checksum: kv.get('header_checksum') ?? '',
    field_set_hash: kv.get('field_set_hash') ?? '',
    sheets: (kv.get('identity_sheets') ?? '').split('|').filter((s) => s !== ''),
    parts: (kv.get('identity_parts') ?? '').split('|').filter((s) => s !== ''),
    issued_by: kv.get('issued_by') ?? '',
    issued_at: kv.get('issued_at') ?? '',
    prefilled: kv.get('prefilled') === 'yes',
  };
}

/**
 * Verifies an uploaded workbook's identity: the signature must match the claimed identity and the
 * actual sheet set must be the signed one. An unsigned file is `legacy_unsigned` (issued before
 * signing) — the settings decide whether that is still accepted; a present-but-wrong signature is
 * always `invalid`, whatever the settings say.
 */
export function verifyTemplateIdentity(
  kv: Map<string, string>,
  actualSheets: string[],
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): IdentityVerdict {
  const signature = kv.get('identity_signature') ?? '';
  if (!signature) {
    if (settings.legacy_until && Date.parse(settings.legacy_until) <= Date.now()) {
      return { status: 'missing', detail: `Unsigned legacy templates stopped being accepted on ${settings.legacy_until}. Download the template again from the system and fill that file.` };
    }
    if (settings.require_signed_template || !settings.allow_legacy_unsigned) {
      return { status: 'missing', detail: 'This template carries no signed identity. Download the template again from the system and fill that file.' };
    }
    return { status: 'legacy_unsigned', detail: 'Template issued before signed identities; accepted by the Excel security settings.' };
  }
  const claimed = identityFromKv(kv);
  const parts = signature.split('.');
  if (parts[0] === 'v2') {
    // Provider-issued identity: only the routed async verifier can check it
    // inside the provider; the sync door never accepts it on local evidence.
    return { status: 'invalid', detail: 'This template was signed by an external key provider and must be verified through the provider door.', key_id: parts[1] };
  }
  if (!claimed || parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]
    || !claimed.kind || !claimed.source || !claimed.header_checksum || !claimed.sheets.includes('_tpl')) {
    return { status: 'invalid', detail: 'The signed identity of this template is not readable. Download the template again from the system.' };
  }
  // ARCH46-26: the plain `_tpl` aliases a surface acts on are bound to the signed identity, so
  // editing register_key/stream (the structure upload's target) or data_sheet (the sheet the
  // template importer reads) cannot redirect a genuinely signed file to another register or
  // sheet while its signature still verifies.
  const aliasScope = [kv.get('register_key') ?? '', kv.get('stream') ?? ''].filter((s) => s !== '');
  const dataSheet = kv.get('data_sheet') ?? '';
  if (aliasScope.some((s) => s !== claimed.project_scope)
    || (dataSheet !== '' && !claimed.sheets.includes(dataSheet))) {
    return { status: 'invalid', detail: 'The identity rows of this template do not match its signed identity. Download the template again from the system.', key_id: parts[1] };
  }
  // The signed sheet set is exact (item 4): adding, removing or renaming a sheet breaks the
  // identity, so no unsigned sheet can ride beside the issued ones into the importer.
  const actual = new Set(actualSheets);
  if (actual.size !== claimed.sheets.length || claimed.sheets.some((s) => !actual.has(s))) {
    return { status: 'invalid', detail: 'The sheets of this file are not the issued template sheets. Download the template again and fill it without adding, removing or renaming its sheets.', key_id: parts[1] };
  }
  const claimedParts = [...kv.entries()].filter(([k]) => k.startsWith('part:')).map(([k, v]) => `${k.slice(5)}=${v}`).sort((a, b) => a.localeCompare(b));
  const signedParts = [...(claimed.parts ?? [])].sort((a, b) => a.localeCompare(b));
  if (claimedParts.length !== signedParts.length || claimedParts.some((x, i) => x !== signedParts[i])) {
    return { status: 'invalid', detail: 'The part checksums of this file are not the issued ones. Download the template again from the system.', key_id: parts[1] };
  }
  const canonical = canonicalIdentity(claimed);
  for (const entry of verifyKeys()) {
    if (entry.id !== parts[1]) continue;
    const expected = createHmac('sha256', entry.key).update(canonical, 'utf8').digest();
    let given: Buffer;
    try { given = Buffer.from(parts[2], 'base64url'); } catch { break; }
    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      return { status: 'valid', detail: 'Signed template identity verified.', key_id: entry.id };
    }
  }
  return { status: 'invalid', detail: 'The signed identity of this template does not verify: the file was changed after it was issued, or it was not issued by this system. Download the template again from the system.', key_id: parts[1] };
}

/**
 * Routed verification: v1 identities verify locally exactly as before; a v2
 * (provider-issued) identity first passes every structural check the sync
 * door applies, then verifies inside the provider at its signing
 * key_version through the rotation overlap. Any provider failure is
 * `invalid` here — the upload is refused, never waved through (fail-closed).
 */
export async function verifyTemplateIdentityRouted(
  kv: Map<string, string>,
  actualSheets: string[],
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): Promise<IdentityVerdict> {
  const signature = kv.get('identity_signature') ?? '';
  const parts = signature.split('.');
  if (parts[0] !== 'v2') return verifyTemplateIdentity(kv, actualSheets, settings);
  const claimed = identityFromKv(kv);
  const version = Number(parts[2] ?? '');
  if (!claimed || parts.length !== 4 || !parts[1] || !Number.isInteger(version) || version < 1 || !parts[3]
    || !claimed.kind || !claimed.source || !claimed.header_checksum || !claimed.sheets.includes('_tpl')) {
    return { status: 'invalid', detail: 'The signed identity of this template is not readable. Download the template again from the system.' };
  }
  const aliasScope = [kv.get('register_key') ?? '', kv.get('stream') ?? ''].filter((x) => x !== '');
  const dataSheet = kv.get('data_sheet') ?? '';
  if (aliasScope.some((x) => x !== claimed.project_scope)
    || (dataSheet !== '' && !claimed.sheets.includes(dataSheet))) {
    return { status: 'invalid', detail: 'The identity rows of this template do not match its signed identity. Download the template again from the system.', key_id: parts[1] };
  }
  const actual = new Set(actualSheets);
  if (actual.size !== claimed.sheets.length || claimed.sheets.some((x) => !actual.has(x))) {
    return { status: 'invalid', detail: 'The sheets of this file are not the issued template sheets. Download the template again and fill it without adding, removing or renaming its sheets.', key_id: parts[1] };
  }
  const claimedParts = [...kv.entries()].filter(([k]) => k.startsWith('part:')).map(([k, v]) => `${k.slice(5)}=${v}`).sort((a, b) => a.localeCompare(b));
  const signedParts = [...(claimed.parts ?? [])].sort((a, b) => a.localeCompare(b));
  if (claimedParts.length !== signedParts.length || claimedParts.some((x, i) => x !== signedParts[i])) {
    return { status: 'invalid', detail: 'The part checksums of this file are not the issued ones. Download the template again from the system.', key_id: parts[1] };
  }
  let given: Buffer;
  try { given = Buffer.from(parts[3], 'base64url'); } catch { given = Buffer.alloc(0); }
  if (given.length === 0) {
    return { status: 'invalid', detail: 'The signed identity of this template does not verify: the file was changed after it was issued, or it was not issued by this system. Download the template again from the system.', key_id: parts[1] };
  }
  try {
    const verdict = await verifyForPurpose('excel_template',
      Buffer.from(canonicalIdentity(claimed), 'utf8'), given, version, () => false);
    if (verdict.valid) return { status: 'valid', detail: 'Signed template identity verified by the key provider.', key_id: parts[1] };
  } catch { /* fail-closed below */ }
  return { status: 'invalid', detail: 'The signed identity of this template does not verify: the file was changed after it was issued, or it was not issued by this system. Download the template again from the system.', key_id: parts[1] };
}
