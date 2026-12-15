const DATA_KEY_BYTES = 32;
const KEY_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export interface MasterKeys {
  readonly activeId: string;
  readonly keys: ReadonlyMap<string, Buffer>;
}

function decodeKey(raw: string): Buffer | null {
  const s = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) {
    const b = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (b.length === DATA_KEY_BYTES) return b;
  }
  return null;
}

/** Reads FILE_ENC_KEY, FILE_ENC_KEY_ID and FILE_ENC_OLD_KEYS. Throws a readable error when a key is malformed or an id is repeated. */
export function parseMasterKeys(env: { FILE_ENC_KEY?: string; FILE_ENC_KEY_ID?: string; FILE_ENC_OLD_KEYS?: string }): MasterKeys {
  const activeId = (env.FILE_ENC_KEY_ID ?? '').trim() || 'k1';
  if (!KEY_ID_RE.test(activeId)) throw new Error('FILE_ENC_KEY_ID may contain letters, digits, _ and - only (1 to 40 characters)');
  const active = decodeKey(env.FILE_ENC_KEY ?? '');
  if (!active) throw new Error('FILE_ENC_KEY must be 32 bytes: 64 hex characters (openssl rand -hex 32) or base64');
  const keys = new Map<string, Buffer>([[activeId, active]]);
  for (const part of (env.FILE_ENC_OLD_KEYS ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const i = part.indexOf(':');
    const id = part.slice(0, i).trim();
    const key = i > 0 ? decodeKey(part.slice(i + 1)) : null;
    if (!KEY_ID_RE.test(id) || !key) throw new Error('FILE_ENC_OLD_KEYS must look like id:key,id:key (each key 32 bytes)');
    if (keys.has(id)) throw new Error(`FILE_ENC_OLD_KEYS repeats the key id ${id}`);
    keys.set(id, key);
  }
  return { activeId, keys };
}

