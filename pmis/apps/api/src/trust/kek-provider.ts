import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  unwrapDekWithKek, wrapDekWithKek, type KekRef, type SecretEnvelope,
} from './envelope';
import { loggedFallback } from '../common/logged-fallback';

/**
 * ARC-06 unified KmsProvider for the envelope KEK (Master decision 806).
 * The KEK lives outside the database, always:
 *  - local-file (default): a 0400 file holding versioned 32-byte keys;
 *  - docker-secret: /run/secrets/<name> (Docker Secrets mount);
 *  - systemd-credential: $CREDENTIALS_DIRECTORY/<name> (LoadCredential);
 *  - vault-transit: OpenBao / HashiCorp Vault transit wrap/unwrap of the
 *    DEK only, through the existing native wrapper door.
 * Rotation is versioned (kek_version/key_id on every envelope): the file
 * carries current + previous versions, new secrets wrap under current,
 * old envelopes unwrap under their recorded version, and the re-wrap
 * path moves every row to current without downtime or re-entry.
 * Status answers metadata only; key material never leaves this module.
 */
type KekProviderKind = 'local-file' | 'docker-secret' | 'systemd-credential' | 'vault-transit';

export interface KekSettings {
  enabled: boolean;
  provider: KekProviderKind;
  /** local-file: absolute path of the 0400 KEK file. */
  path: string;
  /** docker-secret / systemd-credential: the secret/credential name. */
  name: string;
  key_id: string;
  kek_version: number;
  /** vault-transit: https endpoint of OpenBao/Vault. */
  endpoint: string;
  /** vault-transit: 0400 file holding the token (outside the database). */
  token_path: string;
}

const KEK_DEFAULTS: KekSettings = {
  enabled: true,
  provider: 'local-file',
  path: '/etc/pmis/trust-kek.json',
  name: 'trust-kek',
  key_id: 'trust-kek',
  kek_version: 1,
  endpoint: '',
  token_path: '/etc/pmis/vault-token',
};

export function normalizeKekSettings(raw: unknown): KekSettings {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const provider = (['local-file', 'docker-secret', 'systemd-credential', 'vault-transit'] as const)
    .find((p) => p === o.provider) ?? KEK_DEFAULTS.provider;
  const str = (v: unknown, fallback: string, max = 300): string =>
    (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fallback);
  const version = typeof o.kek_version === 'number' && Number.isInteger(o.kek_version) && o.kek_version >= 1
    ? o.kek_version : KEK_DEFAULTS.kek_version;
  return {
    enabled: o.enabled !== false,
    provider,
    path: str(o.path, KEK_DEFAULTS.path),
    name: str(o.name, KEK_DEFAULTS.name, 120).replace(/[^A-Za-z0-9_.-]/g, ''),
    key_id: str(o.key_id, KEK_DEFAULTS.key_id, 160),
    kek_version: version,
    endpoint: str(o.endpoint, '', 300),
    token_path: str(o.token_path, KEK_DEFAULTS.token_path),
  };
}

/** Where the KEK file is for file-backed providers; null for vault-transit. */
export function resolveKekPath(cfg: KekSettings, credentialsDirectory?: string): string | null {
  switch (cfg.provider) {
    case 'local-file': return cfg.path;
    case 'docker-secret': return join('/run/secrets', cfg.name);
    case 'systemd-credential': {
      const dir = credentialsDirectory;
      return dir ? join(dir, cfg.name) : null;
    }
    case 'vault-transit': return null;
  }
}

export interface KekFile {
  key_id: string;
  current_version: number;
  keys: Map<number, Buffer>;
  mode: number;
}

function decodeKey(value: string): Buffer | null {
  const raw = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const b64 = Buffer.from(raw, 'base64');
  return b64.length === 32 ? b64 : null;
}

/**
 * Load a versioned KEK file. Accepted shapes:
 *  - JSON {"key_id": "...", "current_version": 2, "keys": {"1": "<b64|hex>", "2": "..."}}
 *  - a single base64/hex/raw 32-byte key (version 1).
 * The file must be owner-only (0400/0600): any group/other bit refuses,
 * so a world-readable KEK can never silently protect secrets.
 */
export function loadKekFile(path: string): KekFile {
  const st = statSync(path);
  const mode = st.mode & 0o777;
  if (mode & 0o077) {
    throw new Error(`KEK file ${path} must be owner-only (0400); current mode is 0${mode.toString(8)}.`);
  }
  const raw = readFileSync(path);
  const text = raw.toString('utf8').trim();
  if (text.startsWith('{')) {
    const parsed = JSON.parse(text) as { key_id?: unknown; current_version?: unknown; keys?: Record<string, unknown> };
    const keys = new Map<number, Buffer>();
    for (const [v, value] of Object.entries(parsed.keys ?? {})) {
      const version = Number(v);
      const key = typeof value === 'string' ? decodeKey(value) : null;
      if (Number.isInteger(version) && version >= 1 && key) keys.set(version, key);
    }
    if (!keys.size) throw new Error(`KEK file ${path} carries no usable 32-byte key version.`);
    const current = typeof parsed.current_version === 'number' && keys.has(parsed.current_version)
      ? parsed.current_version : Math.max(...keys.keys());
    return {
      key_id: typeof parsed.key_id === 'string' && parsed.key_id ? parsed.key_id : KEK_DEFAULTS.key_id,
      current_version: current, keys, mode,
    };
  }
  const single = raw.length === 32 && !/^[0-9a-fA-F]{64}$/.test(text) && Buffer.from(text, 'base64').length !== 32
    ? raw : decodeKey(text);
  if (!single) throw new Error(`KEK file ${path} must hold a 32-byte key (base64, hex, raw) or versioned JSON.`);
  return { key_id: KEK_DEFAULTS.key_id, current_version: 1, keys: new Map([[1, single]]), mode };
}

/** Vault transit wrap/unwrap door (nativeKeyWrapper 'vault' in the service). */
export interface VaultTransitDoor {
  wrap(dek: Buffer, keyVersion?: number): Promise<string>;
  unwrap(wrapped: string): Promise<Buffer | null>;
}

export interface KekStatus {
  provider: KekProviderKind;
  key_id: string;
  kek_version: number;
  present: boolean;
  mode_ok: boolean;
  versions: number[];
  detail: string;
}

export class KekProvider {
  constructor(
    private readonly cfg: KekSettings,
    private readonly vault?: VaultTransitDoor,
    private readonly credentialsDirectory?: string,
  ) {}

  get settings(): KekSettings { return this.cfg; }

  currentRef(): KekRef {
    return { provider: this.cfg.provider, key_id: this.cfg.key_id, kek_version: this.cfg.kek_version };
  }

  private file(): KekFile {
    const path = resolveKekPath(this.cfg, this.credentialsDirectory);
    if (!path) {
      throw new Error(this.cfg.provider === 'systemd-credential'
        ? 'systemd credential directory is not set (LoadCredential missing); KEK unavailable.'
        : 'KEK provider has no file path configured.');
    }
    return loadKekFile(path);
  }

  /** Metadata-only health: presence, permissions, versions. No material. */
  status(): KekStatus {
    const base = { provider: this.cfg.provider, key_id: this.cfg.key_id, kek_version: this.cfg.kek_version };
    if (this.cfg.provider === 'vault-transit') {
      const present = Boolean(this.cfg.endpoint && this.vault);
      return { ...base, present, mode_ok: present, versions: [this.cfg.kek_version],
        detail: present ? 'Vault transit endpoint configured.' : 'Vault transit endpoint/token not configured.' };
    }
    try {
      const file = this.file();
      return { ...base, key_id: file.key_id, kek_version: file.current_version,
        present: true, mode_ok: true, versions: [...file.keys.keys()].sort((a, b) => a - b),
        detail: `KEK file present, mode 0${file.mode.toString(8)}, current version ${file.current_version}.` };
    } catch (e) {
      return { ...base, present: false, mode_ok: false, versions: [],
        detail: e instanceof Error ? e.message : 'KEK unavailable.' };
    }
  }

  /** The ref new envelopes are wrapped under (file current version wins). */
  activeRef(): KekRef {
    if (this.cfg.provider === 'vault-transit') return this.currentRef();
    const file = this.file();
    return { provider: this.cfg.provider, key_id: file.key_id, kek_version: file.current_version };
  }

  async wrapDek(dek: Buffer, kind: string, ref: KekRef): Promise<string> {
    if (this.cfg.provider === 'vault-transit') {
      if (!this.vault) throw new Error('Vault transit KEK provider is not connected; secret saving stops.');
      return this.vault.wrap(dek, ref.kek_version);
    }
    const file = this.file();
    const kek = file.keys.get(ref.kek_version);
    if (!kek) throw new Error(`KEK version ${ref.kek_version} is not in the KEK file; rotation cannot wrap.`);
    return wrapDekWithKek(kek, dek, kind, ref);
  }

  async unwrapDek(env: SecretEnvelope): Promise<Buffer | null> {
    if (env.kek.provider === 'vault-transit') {
      if (!this.vault) return null;
      const dek = await this.vault.unwrap(env.wrapped_dek).catch(loggedFallback('kek-provider:unwrap', null));
      return dek && dek.length === 32 ? dek : null;
    }
    let file: KekFile;
    try { file = this.file(); } catch { return null; }
    const kek = file.keys.get(env.kek.kek_version);
    if (!kek) return null;
    return unwrapDekWithKek(kek, env.wrapped_dek, env.kind, env.kek);
  }
}

/** Stored-envelope metadata shape (envelopeMetadata); null = absent/legacy. */
export interface EnvelopeMeta {
  kind: string;
  provider: string;
  key_id: string | null;
  kek_version: number | null;
}

/**
 * ARC-12 recovery link: a database restore alone never restores secrets.
 * The KEK lives outside the database backup, so restore readiness is
 * blocked until the configured KEK is present again and carries every
 * kek_version the stored envelopes were wrapped under. Metadata only:
 * kinds and versions, never material. An empty list means the KEK side
 * of a restore is ready; the signed restore drill itself stays a
 * separate named blocker in the caller.
 */
export function restoreKekBlockers(
  status: KekStatus,
  envelopes: Record<string, EnvelopeMeta | null>,
): string[] {
  const blockers: string[] = [];
  for (const [kind, meta] of Object.entries(envelopes)) {
    if (!meta || meta.kek_version === null) continue;
    if (!status.present) {
      blockers.push(`kek_missing_for_stored_envelope:${kind}`);
    } else if (status.provider !== 'vault-transit'
      && !status.versions.includes(meta.kek_version)) {
      blockers.push(`kek_version_absent:${kind}:v${meta.kek_version}`);
    }
  }
  return blockers;
}
