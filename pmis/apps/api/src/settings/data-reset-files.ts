import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * The quarantine move of the project data reset in Settings (migration 0146), with the rules of tools/data-reset/reset-project-data-quarantine.sh:
 * a stored file of a deleted row is moved (a rename on the same filesystem), never deleted. A key is refused when it is empty, absolute, has an empty, "." or
 * ".." component or does not match the storage key format; when any path component under the store is a symbolic link; when the target is not a regular
 * file; or when its resolved path is not inside the resolved store. A refused or missing key is left where it is and reported, never deleted.
 *
 * The quarantine directory is inside the store (`<STORAGE_DIR>/.pre-reset-<timestamp>`): the API may write only the store (systemd ReadWritePaths, the
 * data root is root 0755), the move stays a rename on one filesystem, and no storage key can name it (a key never starts with a dot).
 */
export const STORAGE_KEY_RE = /^[a-z0-9]+(\/[a-z0-9-]+)+$/;
export const QUARANTINE_PREFIX = '.pre-reset-';

export type FileOutcome = { storage_key: string; outcome: 'moved' | 'missing' | 'refused'; detail: string | null };

const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code;

async function lstatOrNull(p: string) {
  try {
    return await fs.lstat(p);
  } catch (e) {
    if (code(e) === 'ENOENT' || code(e) === 'ENOTDIR') return null;
    throw e;
  }
}

/** UTC timestamp of the quarantine name, as the script's date +%Y%m%d-%H%M%S. */
export function quarantineStamp(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
}

/** The store as it must be: a real directory (not a symbolic link). Returns its resolved path. */
export async function checkStore(store: string): Promise<string> {
  const st = await lstatOrNull(store);
  if (!st) throw new Error(`the document store ${store} does not exist`);
  if (st.isSymbolicLink()) throw new Error(`the document store ${store} is a symbolic link; set STORAGE_DIR to the real directory`);
  if (!st.isDirectory()) throw new Error(`the document store ${store} is not a directory`);
  return fs.realpath(store);
}

/**
 * Makes the quarantine directory (0700, exclusive: it must not exist) inside the store and checks it is a plain directory on the store's filesystem.
 * Returns its absolute path.
 */
export async function makeQuarantine(store: string, stamp = quarantineStamp()): Promise<string> {
  const real = await checkStore(store);
  // The stamp has one-second resolution: a second run in the same second (seen in CI) found the directory already there and was refused with
  // 409 quarantine_unavailable. mkdir without `recursive` fails on an existing name, so a taken name is never reused: try -2, -3, ...
  let dir = '';
  for (let n = 1; ; n++) {
    dir = join(real, `${QUARANTINE_PREFIX}${stamp}${n === 1 ? '' : `-${n}`}`);
    try {
      await fs.mkdir(dir, { mode: 0o700 });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 100) throw e;
    }
  }
  const [d, s] = await Promise.all([fs.lstat(dir), fs.stat(real)]);
  if (!d.isDirectory() || d.isSymbolicLink()) throw new Error(`${dir} is not a plain directory`);
  if (d.dev !== s.dev) throw new Error(`${dir} is not on the filesystem of the store (a move would be a copy)`);
  return dir;
}

/** Why a key is refused ('' = acceptable), or 'missing'. Mirrors quar_check of the script. */
async function check(storeReal: string, store: string, key: string): Promise<string> {
  if (!key) return 'empty key';
  if (key.startsWith('/')) return 'absolute path';
  if (key.includes('//') || key.endsWith('/')) return 'empty path component';
  const parts = key.split('/');
  if (parts.some((c) => c === '' || c === '.' || c === '..')) return 'empty, . or .. path component';
  if (!STORAGE_KEY_RE.test(key)) return 'not a storage key';
  let p = store;
  for (const c of parts) {
    p = join(p, c);
    const st = await lstatOrNull(p);
    if (st?.isSymbolicLink()) return `symbolic link at ${p.slice(store.length + 1)}`;
    if (!st) return 'missing';
  }
  const st = await fs.lstat(p);
  if (!st.isFile()) return 'not a regular file';
  let real: string;
  try {
    real = await fs.realpath(p);
  } catch {
    return 'cannot resolve';
  }
  if (!real.startsWith(`${storeReal}/`)) return 'resolves outside the store';
  return '';
}

/**
 * Moves each key from the store to the same relative path under the quarantine directory. A key already in the quarantine (a move interrupted before its
 * outcome was recorded) counts as moved. Appends MOVED / MISSING / REFUSED lines to `<quarantine>.manifest` (next to it, inside the store).
 */
export async function quarantineFiles(store: string, qdir: string, keys: string[]): Promise<FileOutcome[]> {
  const storeReal = await checkStore(store);
  const q = resolve(qdir);
  if (dirname(q) !== storeReal || !q.slice(storeReal.length + 1).startsWith(QUARANTINE_PREFIX)) {
    throw new Error(`the quarantine ${qdir} is not a ${QUARANTINE_PREFIX}* directory of the store`);
  }
  const qst = await lstatOrNull(q);
  if (!qst) await fs.mkdir(q, { mode: 0o700 });
  else if (qst.isSymbolicLink() || !qst.isDirectory()) throw new Error(`the quarantine ${qdir} is not a plain directory`);
  const out: FileOutcome[] = [];
  const lines: string[] = [];
  for (const key of keys) {
    let why: string;
    try {
      why = await check(storeReal, storeReal, key);
    } catch (e) {
      why = `cannot check (${code(e) ?? 'error'})`;
    }
    if (why === 'missing') {
      const there = STORAGE_KEY_RE.test(key) ? await lstatOrNull(join(q, key)) : null;
      if (there?.isFile() && !there.isSymbolicLink()) {
        out.push({ storage_key: key, outcome: 'moved', detail: 'found in the quarantine' });
        lines.push(`MOVED ${key}`);
      } else {
        out.push({ storage_key: key, outcome: 'missing', detail: null });
        lines.push(`MISSING ${key}`);
      }
      continue;
    }
    if (why) {
      out.push({ storage_key: key, outcome: 'refused', detail: `${why}: left in place` });
      lines.push(`REFUSED ${key} (${why}): left in place`);
      continue;
    }
    const src = join(storeReal, key);
    const dst = join(q, key);
    try {
      await fs.mkdir(dirname(dst), { recursive: true, mode: 0o700 });
      // never over an existing file (mv -n): the target must not exist
      if (await lstatOrNull(dst)) throw Object.assign(new Error('target exists'), { code: 'EEXIST' });
      await fs.rename(src, dst);
      const [a, b] = await Promise.all([lstatOrNull(dst), lstatOrNull(src)]);
      if (!a?.isFile() || b) throw new Error('not moved');
      out.push({ storage_key: key, outcome: 'moved', detail: null });
      lines.push(`MOVED ${key}`);
    } catch (e) {
      out.push({ storage_key: key, outcome: 'refused', detail: `the move failed (${code(e) ?? 'error'}): left in place` });
      lines.push(`REFUSED ${key} (the move failed): left in place`);
    }
  }
  if (lines.length > 0) await fs.appendFile(`${q}.manifest`, `${lines.join('\n')}\n`, { mode: 0o600 });
  return out;
}

/**
 * The generated thumbnails of the given source keys: `thumbs/<same middle path>/<last part>-s<px>-<format>` (and -m). Found by reading the directory, so a
 * thumbnail made under an older size setting is found too. Derived data: the reset moves them to the quarantine with the originals.
 */
export async function thumbKeysFor(store: string, keys: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const key of keys) {
    const parts = key.split('/');
    if (parts.length < 2 || !STORAGE_KEY_RE.test(key) || parts[0] === 'thumbs') continue;
    const last = parts[parts.length - 1]!;
    const dir = join(store, 'thumbs', ...parts.slice(1, -1));
    let names: string[] = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      if (n.startsWith(`${last}-s`) || n.startsWith(`${last}-m`)) out.push(['thumbs', ...parts.slice(1, -1), n].join('/'));
    }
  }
  return out;
}

export type RestoreOutcome = { storage_key: string; outcome: 'restored' | 'missing' | 'refused'; detail: string | null };

/**
 * The way back of the quarantine move: each key goes from the quarantine directory to its own place in the store (a rename on one filesystem). The same care as
 * the move: the key format, no symbolic link on any component of the quarantine side or of the store side, a regular file only, never over an existing file
 * (a key already in the store is refused, so a file written after the reset is never replaced), never a delete. A key not in the quarantine is `missing`.
 * Appends RESTORED / MISSING / REFUSED lines to `<quarantine>.manifest`.
 */
export async function restoreFiles(store: string, qdir: string, keys: string[]): Promise<RestoreOutcome[]> {
  const storeReal = await checkStore(store);
  const q = resolve(qdir);
  if (dirname(q) !== storeReal || !q.slice(storeReal.length + 1).startsWith(QUARANTINE_PREFIX)) {
    throw new Error(`the quarantine ${qdir} is not a ${QUARANTINE_PREFIX}* directory of the store`);
  }
  const qst = await lstatOrNull(q);
  if (!qst) throw new Error(`the quarantine ${qdir} does not exist`);
  if (qst.isSymbolicLink() || !qst.isDirectory()) throw new Error(`the quarantine ${qdir} is not a plain directory`);
  const out: RestoreOutcome[] = [];
  const lines: string[] = [];
  const rec = (key: string, outcome: RestoreOutcome['outcome'], detail: string | null, line: string) => {
    out.push({ storage_key: key, outcome, detail });
    lines.push(line);
  };
  for (const key of keys) {
    if (!STORAGE_KEY_RE.test(key) || key.split('/').some((c) => c === '' || c === '.' || c === '..')) {
      rec(key, 'refused', 'not a storage key: left in the quarantine', `REFUSED-RESTORE ${key} (not a storage key)`);
      continue;
    }
    try {
      const parts = key.split('/');
      let p = q;
      let bad = '';
      for (const c of parts) {
        p = join(p, c);
        const st = await lstatOrNull(p);
        if (st?.isSymbolicLink()) { bad = 'symbolic link in the quarantine'; break; }
        if (!st) { bad = 'missing'; break; }
      }
      if (bad === 'missing') { rec(key, 'missing', null, `MISSING-RESTORE ${key}`); continue; }
      if (bad || !(await fs.lstat(p)).isFile()) { rec(key, 'refused', `${bad || 'not a regular file'}: left in the quarantine`, `REFUSED-RESTORE ${key} (${bad || 'not a regular file'})`); continue; }
      const dst = join(storeReal, key);
      // every component of the store side that exists must be a plain directory, and the file itself must not exist
      let sp = storeReal;
      let blocked = '';
      for (const c of parts.slice(0, -1)) {
        sp = join(sp, c);
        const st = await lstatOrNull(sp);
        if (!st) break;
        if (st.isSymbolicLink() || !st.isDirectory()) { blocked = 'the place in the store is not a plain directory'; break; }
      }
      if (!blocked && (await lstatOrNull(dst))) blocked = 'a file exists at its place';
      if (blocked) { rec(key, 'refused', `${blocked}: left in the quarantine`, `REFUSED-RESTORE ${key} (${blocked})`); continue; }
      await fs.mkdir(dirname(dst), { recursive: true, mode: 0o700 });
      await fs.rename(p, dst);
      const [a, b] = await Promise.all([lstatOrNull(dst), lstatOrNull(p)]);
      if (!a?.isFile() || b) throw new Error('not moved');
      rec(key, 'restored', null, `RESTORED ${key}`);
    } catch (e) {
      rec(key, 'refused', `the move failed (${code(e) ?? 'error'}): left in the quarantine`, `REFUSED-RESTORE ${key} (the move failed)`);
    }
  }
  if (lines.length > 0) await fs.appendFile(`${q}.manifest`, `${lines.join('\n')}\n`, { mode: 0o600 });
  return out;
}
