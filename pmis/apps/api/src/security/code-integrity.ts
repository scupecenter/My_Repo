import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Code integrity (Workspace fingerprint, all code files): a vendor-signed manifest lists the SHA-256 of
 * every code file. The manifest is generated and signed offline / at packaging time with
 * tools/install/code-integrity.mjs (the private key never ships); the installed copy verifies the
 * Ed25519 signature and every file hash at start-up and on the configured interval, and an
 * unsigned or altered update descriptor is refused the same way. A root user on the client server
 * can still patch the check itself: this is tamper evidence and an immediate alert, not a lock.
 */

export interface CodeIntegritySettings {
  enabled: boolean;
  strict_mode: boolean;
  check_interval_minutes: number;
  exclusions: string[];
  manifest_path: string;
  public_key_path: string;
  code_root: string;
}

export interface IntegrityAlertSettings {
  enabled: boolean;
  channels: string[];
  recipient_user_ids: string[];
  recipient_roles: string[];
  throttle_minutes: number;
  alert_on_tamper: boolean;
  alert_on_unsigned_update: boolean;
}

const CODE_INTEGRITY_DEFAULTS: CodeIntegritySettings = {
  enabled: true,
  strict_mode: false,
  check_interval_minutes: 60,
  exclusions: [],
  manifest_path: '',
  public_key_path: '',
  code_root: '',
};

const INTEGRITY_ALERT_DEFAULTS: IntegrityAlertSettings = {
  enabled: true,
  channels: ['in_app', 'email'],
  recipient_user_ids: [],
  recipient_roles: ['system_admin'],
  throttle_minutes: 60,
  alert_on_tamper: true,
  alert_on_unsigned_update: true,
};

const INTEGRITY_CHANNELS = ['in_app', 'email', 'sms', 'whatsapp', 'push'] as const;

/** Bilingual labels for every integrity setting (Settings registry, security section). */
export const INTEGRITY_SETTING_LABELS: Record<string, { en: string; ar: string }> = {
  'security.code_integrity': { en: 'Code integrity fingerprint (all code files)', ar: 'بصمة سلامة الكود (كل ملفات الكود)' },
  'security.code_integrity.enabled': { en: 'Verify code integrity', ar: 'التحقق من سلامة الكود' },
  'security.code_integrity.strict_mode': { en: 'Strict mode: refuse to start when tampering is found', ar: 'الوضع الصارم: رفض التشغيل عند اكتشاف عبث' },
  'security.code_integrity.check_interval_minutes': { en: 'Integrity check interval (minutes)', ar: 'فاصل التحقق من السلامة (دقائق)' },
  'security.code_integrity.exclusions': { en: 'Excluded paths (one pattern per entry)', ar: 'المسارات المستثناة (نمط لكل سطر)' },
  'security.code_integrity.manifest_path': { en: 'Signed manifest path (empty = packaged default)', ar: 'مسار بيان السلامة الموقّع (فارغ = الافتراضي)' },
  'security.code_integrity.public_key_path': { en: 'Vendor public key path (empty = packaged default)', ar: 'مسار المفتاح العام (فارغ = الافتراضي)' },
  'security.code_integrity.code_root': { en: 'Code root path (empty = auto-detected)', ar: 'مسار جذر الكود (فارغ = اكتشاف تلقائي)' },
  'security.integrity_alerts': { en: 'Immediate integrity alerts', ar: 'تنبيهات السلامة الفورية' },
  'security.integrity_alerts.enabled': { en: 'Send integrity alerts immediately', ar: 'إرسال تنبيهات السلامة فورًا' },
  'security.integrity_alerts.channels': { en: 'Alert channels (in_app, email, sms, whatsapp, push)', ar: 'قنوات التنبيه (داخل النظام، بريد، رسائل، واتساب، دفع)' },
  'security.integrity_alerts.recipient_user_ids': { en: 'Alert recipient user ids (empty = System Admins)', ar: 'معرّفات مستلمي التنبيه (فارغ = مديرو النظام)' },
  'security.integrity_alerts.recipient_roles': { en: 'Alert recipient roles', ar: 'أدوار مستلمي التنبيه' },
  'security.integrity_alerts.throttle_minutes': { en: 'Alert throttle (minutes between repeat alerts)', ar: 'تهدئة التنبيه (دقائق بين التنبيهات المتكررة)' },
  'security.integrity_alerts.alert_on_tamper': { en: 'Alert on file modification', ar: 'التنبيه عند تعديل ملف' },
  'security.integrity_alerts.alert_on_unsigned_update': { en: 'Alert on unsigned update attempt', ar: 'التنبيه عند محاولة تحديث غير موقّع' },
};

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function asBool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function asInt(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}
function asStrings(v: unknown, d: string[]): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [...d];
}
function asText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export function parseCodeIntegritySettings(raw: unknown): CodeIntegritySettings {
  const r = asRecord(raw);
  return {
    enabled: asBool(r.enabled, CODE_INTEGRITY_DEFAULTS.enabled),
    strict_mode: asBool(r.strict_mode, CODE_INTEGRITY_DEFAULTS.strict_mode),
    check_interval_minutes: asInt(r.check_interval_minutes, CODE_INTEGRITY_DEFAULTS.check_interval_minutes, 1, 10080),
    exclusions: asStrings(r.exclusions, CODE_INTEGRITY_DEFAULTS.exclusions),
    manifest_path: asText(r.manifest_path),
    public_key_path: asText(r.public_key_path),
    code_root: asText(r.code_root),
  };
}

export function parseIntegrityAlertSettings(raw: unknown): IntegrityAlertSettings {
  const r = asRecord(raw);
  const channels = asStrings(r.channels, INTEGRITY_ALERT_DEFAULTS.channels).filter((c) =>
    (INTEGRITY_CHANNELS as readonly string[]).includes(c),
  );
  return {
    enabled: asBool(r.enabled, INTEGRITY_ALERT_DEFAULTS.enabled),
    channels: channels.length > 0 ? channels : [...INTEGRITY_ALERT_DEFAULTS.channels],
    recipient_user_ids: asStrings(r.recipient_user_ids, []),
    recipient_roles: asStrings(r.recipient_roles, INTEGRITY_ALERT_DEFAULTS.recipient_roles),
    throttle_minutes: asInt(r.throttle_minutes, INTEGRITY_ALERT_DEFAULTS.throttle_minutes, 0, 10080),
    alert_on_tamper: asBool(r.alert_on_tamper, true),
    alert_on_unsigned_update: asBool(r.alert_on_unsigned_update, true),
  };
}

const MANIFEST_FORMAT = 'workspace-integrity-manifest/1';
/** Read-only compatibility: manifests signed before the Workspace naming still verify; new manifests never carry it. */
const LEGACY_MANIFEST_FORMAT = 'sham-integrity-manifest/1';

export interface IntegrityManifest {
  format: string;
  generated_at: string;
  algorithm: 'SHA-256';
  files: Record<string, string>;
  signature?: { algorithm: 'Ed25519'; value: string };
}

type IntegrityFindingKind =
  | 'modified'
  | 'missing'
  | 'added'
  | 'unsigned_manifest'
  | 'bad_signature'
  | 'manifest_missing'
  | 'unsigned_update';

export interface IntegrityFinding {
  kind: IntegrityFindingKind;
  path: string;
  expected?: string;
  actual?: string;
}

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.sql', '.sh', '.json', '.yml', '.yaml',
  '.css', '.html', '.prisma', '.toml', '.md',
]);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', 'uploads', 'storage', '.turbo']);

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Exclusion patterns: a trailing slash or plain prefix matches a tree; `*` matches within one segment, `**` across segments. */
function isExcluded(path: string, exclusions: string[]): boolean {
  const p = path.split(sep).join('/');
  for (const raw of exclusions) {
    const pat = raw.split(sep).join('/').replace(/^\.\//, '');
    if (!pat) continue;
    if (!pat.includes('*')) {
      const prefix = pat.endsWith('/') ? pat : `${pat}/`;
      if (p === pat || p.startsWith(prefix)) return true;
      continue;
    }
    const rx = new RegExp(
      `^${pat.split('**').map((s) => s.split('*').map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`,
    );
    if (rx.test(p)) return true;
  }
  return false;
}

/** The SHA-256 of every code file under root, keyed by slash-separated relative path, sorted. */
function collectCodeFiles(root: string, exclusions: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (isExcluded(rel, exclusions)) continue;
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) {
        const dot = name.lastIndexOf('.');
        if (dot > 0 && CODE_EXTENSIONS.has(name.slice(dot).toLowerCase())) out[rel] = sha256Hex(readFileSync(full));
      }
    }
  };
  walk(root);
  return out;
}

function canonical(m: Omit<IntegrityManifest, 'signature'>): string {
  const files: Record<string, string> = {};
  for (const k of Object.keys(m.files).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) files[k] = m.files[k] as string;
  return JSON.stringify({ format: m.format, generated_at: m.generated_at, algorithm: m.algorithm, files });
}

/** Platform contract (docs/reference/platform-contracts.md): generate + sign a manifest.
 * Vendor/packaging side only, mirrored by tools/install/code-integrity.mjs generate; the
 * private key is supplied by the vendor flow and never ships to a client, which carries
 * only the signed manifest and the public key. No in-app caller is wired on purpose. */
export function buildSignedManifest(
  root: string,
  privateKeyPem: string,
  exclusions: string[] = [],
  generatedAt = new Date().toISOString(),
): IntegrityManifest {
  const base = { format: MANIFEST_FORMAT, generated_at: generatedAt, algorithm: 'SHA-256' as const, files: collectCodeFiles(root, exclusions) };
  const value = sign(null, Buffer.from(canonical(base)), createPrivateKey(privateKeyPem)).toString('base64');
  return { ...base, signature: { algorithm: 'Ed25519', value } };
}

function verifyManifestSignature(manifest: IntegrityManifest, publicKeyPem: string): boolean {
  if (!manifest.signature || manifest.signature.algorithm !== 'Ed25519' || !manifest.signature.value) return false;
  try {
    return verify(null, Buffer.from(canonical(manifest)), createPublicKey(publicKeyPem), Buffer.from(manifest.signature.value, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Verify an installed tree against its signed manifest. Clean = no findings. An unsigned or
 * badly signed manifest is itself a finding and file hashes are not trusted from it.
 */
export function verifyIntegrity(
  root: string,
  manifest: IntegrityManifest | null,
  publicKeyPem: string | null,
  exclusions: string[] = [],
): IntegrityFinding[] {
  if (!manifest) return [{ kind: 'manifest_missing', path: '' }];
  if ((manifest.format !== MANIFEST_FORMAT && manifest.format !== LEGACY_MANIFEST_FORMAT) || !manifest.signature?.value) {
    return [{ kind: 'unsigned_manifest', path: '' }];
  }
  if (!publicKeyPem || !verifyManifestSignature(manifest, publicKeyPem)) {
    return [{ kind: 'bad_signature', path: '' }];
  }
  const actual = collectCodeFiles(root, exclusions);
  const findings: IntegrityFinding[] = [];
  for (const [path, expected] of Object.entries(manifest.files)) {
    if (isExcluded(path, exclusions)) continue;
    if (!(path in actual)) findings.push({ kind: 'missing', path, expected });
    else if (actual[path] !== expected) findings.push({ kind: 'modified', path, expected, actual: actual[path] });
  }
  for (const path of Object.keys(actual)) {
    if (!(path in manifest.files)) findings.push({ kind: 'added', path, actual: actual[path] });
  }
  return findings.sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

/** An update descriptor must carry a valid vendor signature; anything else is an unsigned update attempt. */
export function assessUpdateDescriptor(
  descriptor: { signature?: string; payload?: string } | null,
  publicKeyPem: string | null,
): IntegrityFinding[] {
  if (!descriptor || !descriptor.signature || !descriptor.payload) return [{ kind: 'unsigned_update', path: '' }];
  if (!publicKeyPem) return [{ kind: 'unsigned_update', path: '' }];
  try {
    const ok = verify(null, Buffer.from(descriptor.payload), createPublicKey(publicKeyPem), Buffer.from(descriptor.signature, 'base64'));
    return ok ? [] : [{ kind: 'unsigned_update', path: '' }];
  } catch {
    return [{ kind: 'unsigned_update', path: '' }];
  }
}

/** Throttle: the first alert goes immediately; repeats wait throttle_minutes (0 = never throttle). */
export function shouldAlert(lastAlertAt: Date | null, throttleMinutes: number, now = new Date()): boolean {
  if (!lastAlertAt || throttleMinutes <= 0) return true;
  return now.getTime() - lastAlertAt.getTime() >= throttleMinutes * 60_000;
}

export interface IntegrityAlert {
  kind: 'code_tamper' | 'unsigned_update';
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  channels: string[];
  recipient_user_ids: string[];
  recipient_roles: string[];
  findings: IntegrityFinding[];
}

/** Build the immediate alert (bilingual) for tampering or an unsigned update attempt, or null when alerts are off for it. */
export function buildIntegrityAlert(
  kind: 'code_tamper' | 'unsigned_update',
  findings: IntegrityFinding[],
  settings: IntegrityAlertSettings,
): IntegrityAlert | null {
  if (!settings.enabled || findings.length === 0) return null;
  if (kind === 'code_tamper' && !settings.alert_on_tamper) return null;
  if (kind === 'unsigned_update' && !settings.alert_on_unsigned_update) return null;
  const sample = findings.slice(0, 10).map((f) => `${f.kind}: ${f.path || '(manifest)'}`).join('\n');
  const more = findings.length > 10 ? `\n… +${findings.length - 10}` : '';
  return {
    kind,
    title_en: kind === 'code_tamper' ? 'Code integrity alert: file modification detected' : 'Code integrity alert: unsigned update attempt',
    title_ar: kind === 'code_tamper' ? 'تنبيه سلامة الكود: اكتُشف تعديل على ملف' : 'تنبيه سلامة الكود: محاولة تحديث غير موقّع',
    body_en: `${findings.length} integrity finding(s) against the signed Workspace fingerprint manifest:\n${sample}${more}`,
    body_ar: `${findings.length} نتيجة سلامة مقابل بيان بصمة Workspace الموقّع:\n${sample}${more}`,
    channels: settings.channels,
    recipient_user_ids: settings.recipient_user_ids,
    recipient_roles: settings.recipient_roles,
    findings,
  };
}

/** Read a manifest file if present and parseable; null when absent or unreadable. */
export function readManifest(path: string): IntegrityManifest | null {
  try {
    if (!path || !existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as IntegrityManifest;
  } catch {
    return null;
  }
}
