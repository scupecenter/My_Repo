import { diffLeaves, type Change } from './changeDiff';
import { perfSettings } from '@/lib/perf';
import type { Problem } from './types';

const RUNTIME_SERVER_KEY = 'connect-mobile.serverUrl';
function runtimeApiBase(): string | null {
  try {
    const v = localStorage.getItem(RUNTIME_SERVER_KEY);
    if (!v) return null;
    const u = new URL(v);
    return u.protocol === 'https:' ? `${u.origin}/api/v1` : null;
  } catch { return null; }
}
/** Build-time CONNECT_SERVER_URL (VITE_API_BASE_URL) wins, then the on-device runtime override, then same-origin. */
export const API_BASE: string = import.meta.env.VITE_API_BASE_URL ?? runtimeApiBase() ?? '/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public problem: Problem) {
    super(problem.detail ?? problem.title);
  }
  get code() {
    return this.problem.code as string;
  }
}

/** One-line problem text for settings screens: field errors with their paths, else detail/message. */
export const apiErrorText = (e: ApiError | null | undefined) =>
  e ? (e.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e.problem?.detail || e.message) : '';

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null | Array<string | number>>;
  body?: unknown;
  /** Resource version; sent as `If-Match: "<version>"`. */
  version?: number;
  idempotencyKey?: string;
  /** Extra request headers, for example `X-Workspace-Live: 1` on timer-driven polling. */
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Called with the response headers of a successful call (for example to read the ETag). */
  onHeaders?: (h: Headers) => void;
  /** GET only: set false to opt out of sharing one in-flight request with identical concurrent GETs. Mutations never share. */
  dedupe?: boolean;
}

/** Resolves true once the user re-authenticated; false = cancelled. */
type StepUpHandler = (problem: Problem) => Promise<boolean>;

let csrf = '';
let stepUpHandler: StepUpHandler | null = null;
let pendingStepUp: Promise<boolean> | null = null;

let passwordChangeHandler: (() => void) | null = null;

let identityGeneration = 0;
export const setCsrfToken = (t: string) => {
  // A new CSRF token means a new session identity: its GETs must never share an in-flight request with the previous identity's.
  if (t !== csrf) identityGeneration++;
  csrf = t;
};

/** Who/where a read belongs to. Part of every shared-GET key, so identities, projects and languages never share a response. */
interface RequestScope { identity?: string; project?: string; language?: string }
let requestScope: RequestScope = {};
export function setRequestScope(next: Partial<RequestScope>) { requestScope = { ...requestScope, ...next }; }
function requestScopeKey(): string {
  let language = requestScope.language ?? '';
  if (!language && typeof document !== 'undefined') language = document.documentElement.lang ?? '';
  if (!language) { try { language = localStorage.getItem('workspace.locale') ?? localStorage.getItem('pmis.locale') ?? ''; } catch { language = ''; } }
  return [requestScope.identity ?? `session-${identityGeneration}`, requestScope.project ?? '', language].join('|');
}
/** Called on any 403 `password_change_required`; the app shows the change-password screen. */
export const setPasswordChangeHandler = (h: (() => void) | null) => { passwordChangeHandler = h; };
export const setStepUpHandler = (h: StepUpHandler | null) => { stepUpHandler = h; };

/** Settings change preview: resolves true to go on with the save, false = the person went back. Not set = no preview (tests, public pages). */
type ChangePreviewHandler = (preview: { path: string; changes: Change[] }) => Promise<boolean>;
let changePreviewHandler: ChangePreviewHandler | null = null;
export const setChangePreviewHandler = (h: ChangePreviewHandler | null) => { changePreviewHandler = h; };

// IDs from the URL or the server are interpolated into paths: refuse anything that could walk to another endpoint.
const SAFE_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;
export function assertSafePath(path: string) {
  if (!path.startsWith('/') || !path.slice(1).split('/').every((seg) => SAFE_SEGMENT.test(seg) && seg !== '..'))
    throw new ApiError(400, { type: 'about:blank', status: 400, code: 'validation_failed', title: 'Unsafe request path' });
}

function buildUrl(path: string, query: RequestOptions['query']) {
  assertSafePath(path);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => q.append(k, String(x)));
    else q.set(k, String(v));
  }
  const s = q.toString();
  return `${API_BASE}${path}${s ? `?${s}` : ''}`;
}

async function toProblem(res: Response): Promise<Problem> {
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    try {
      const p = await res.json();
      if (p && typeof p === 'object') return { title: res.statusText, status: res.status, code: 'unknown', type: 'about:blank', ...p } as unknown as Problem;
    } catch { /* fall through */ }
  }
  return { type: 'about:blank', title: res.statusText || 'Error', status: res.status, code: 'unknown' } as unknown as Problem;
}

async function requestOnce<T>(method: string, path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  // Settings change preview: a save of a setting first shows what changes (the saved value against the new one) and waits for the person to confirm.
  if (method === 'PUT' && !retried && changePreviewHandler && path.startsWith('/settings/') && path !== '/settings/ui-prefs' && opts.body && typeof opts.body === 'object') { // personal ui-prefs (sidebar state) are not a setting save: never previewed
    let before: unknown;
    try { before = await request<unknown>('GET', path); } catch { before = undefined; }
    const changes = before === undefined ? [] : diffLeaves(before, opts.body);
    if (changes.length && !(await changePreviewHandler({ path, changes }))) {
      throw new ApiError(499, { type: 'about:blank', title: 'Not saved', status: 499, code: 'cancelled' } as unknown as Problem);
    }
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData; // browser sets the multipart boundary
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (opts.version !== undefined) headers['If-Match'] = `"${opts.version}"`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  Object.assign(headers, opts.headers);
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;

  const res = await fetch(buildUrl(path, opts.query), {
    method,
    headers,
    credentials: 'include',
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    signal: opts.signal,
  });
  if (res.ok) {
    opts.onHeaders?.(res.headers);
    const text = res.status === 204 ? '' : await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  const problem = await toProblem(res);
  if (res.status === 401 && problem.code === 'step_up_required' && stepUpHandler && !retried) {
    // One step-up covers every request waiting on it (and a whole bulk body).
    pendingStepUp ??= stepUpHandler(problem).finally(() => { pendingStepUp = null; });
    if (await pendingStepUp) return requestOnce<T>(method, path, opts, true);
  }
  if (res.status === 403 && problem.code === 'password_change_required') passwordChangeHandler?.();
  throw new ApiError(res.status, problem);
}


/** One in-flight GET shared by identical concurrent callers. Forgotten on settle: this is not a cache. */
interface InFlightGet { promise: Promise<unknown>; controller: AbortController; waiters: number; settled: boolean; headers?: Headers }
const inFlightGets = new Map<string, InFlightGet>();

function abortError(): Error {
  try { return new DOMException('The request was aborted', 'AbortError'); }
  catch { const e = new Error('The request was aborted'); e.name = 'AbortError'; return e; }
}

/**
 * Share `run` between concurrent callers with the same key. One caller aborting only detaches that
 * caller; the network request itself is aborted when its last waiter goes away (a stale search/filter
 * superseded by a newer one), never while another screen still waits for the same answer.
 */
function sharedGet<T>(key: string, run: (signal: AbortSignal, onHeaders: (h: Headers) => void) => Promise<T>, signal?: AbortSignal, onHeaders?: (h: Headers) => void): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  let entry = inFlightGets.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: InFlightGet = { controller, waiters: 0, settled: false, promise: Promise.resolve() };
    created.promise = (async () => {
      try { return await run(controller.signal, (h) => { created.headers = h; }); }
      finally { created.settled = true; if (inFlightGets.get(key) === created) inFlightGets.delete(key); }
    })();
    entry = created;
    inFlightGets.set(key, entry);
  }
  const shared = entry;
  shared.waiters++;
  let released = false;
  const release = (abortIfLast: boolean) => {
    if (released) return;
    released = true;
    shared.waiters--;
    if (abortIfLast && shared.waiters === 0 && !shared.settled) shared.controller.abort();
  };
  const waited = signal
    ? Promise.race([
        shared.promise,
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(abortError()), { once: true });
        }),
      ])
    : shared.promise;
  return waited.then(
    (value) => { release(false); if (shared.headers) onHeaders?.(shared.headers); return value as T; },
    (error: unknown) => { release(true); throw error; },
  );
}

/** The sharing key of a GET, or null when this call must go to the network alone (mutations, bodies, opt-out, setting off). */
function dedupeKey(method: string, path: string, opts: RequestOptions): string | null {
  if (method !== 'GET' || opts.body !== undefined || opts.dedupe === false || !perfSettings().dedupeGet) return null;
  const headers = Object.entries(opts.headers ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return [requestScopeKey(), method, buildUrl(path, opts.query), JSON.stringify(headers), opts.version ?? '', opts.idempotencyKey ?? ''].join('\n');
}

async function request<T>(method: string, path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const key = retried ? null : dedupeKey(method, path, opts);
  if (!key) return requestOnce<T>(method, path, opts, retried);
  return sharedGet<T>(key, (signal, onHeaders) => requestOnce<T>(method, path, { ...opts, signal, onHeaders }, retried), opts.signal, opts.onHeaders);
}

export const api = {
  get: <T>(p: string, o?: RequestOptions) => request<T>('GET', p, o),
  post: <T>(p: string, o?: RequestOptions) => request<T>('POST', p, o),
  patch: <T>(p: string, o?: RequestOptions) => request<T>('PATCH', p, o),
  put: <T>(p: string, o?: RequestOptions) => request<T>('PUT', p, o),
  del: <T>(p: string, o?: RequestOptions) => request<T>('DELETE', p, o),
};

/** RFC 6266: prefer filename*=UTF-8''..., then filename=, else a safe default. Path separators are stripped. */
export function parseFilename(cd: string | null): string {
  let name: string | undefined;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)'[^']*'([^;]+)/.exec(cd ?? '')?.[1];
  if (star) {
    try {
      name = decodeURIComponent(star.trim().replace(/^"|"$/g, ''));
    } catch {
      name = undefined;
    }
  }
  name ??= /filename\s*=\s*("([^"]*)"|[^;]+)/.exec(cd ?? '')?.[1]?.trim().replace(/^"|"$/g, '');
  name = name?.replace(/[\\/\0]/g, '_').trim();
  return name || 'download';
}

/** Fetch a text file (an HTML form of the Library, contract 0.15.70) with the session cookie; the server audits the read. */
export async function fetchText(path: string, query?: RequestOptions['query'], signal?: AbortSignal): Promise<string> {
  const url = buildUrl(path, query);
  const run = async (sig: AbortSignal) => {
    const res = await fetch(url, { credentials: 'include', headers: { Accept: 'text/html' }, signal: sig });
    if (!res.ok) throw new ApiError(res.status, await toProblem(res));
    return res.text();
  };
  return perfSettings().dedupeGet ? sharedGet(`text\n${requestScopeKey()}\n${url}`, run, signal) : run(signal ?? new AbortController().signal);
}

/** Fetch a file as a Blob (an in-page preview of an image or a PDF; the server audits the download). */
export async function fetchBlob(path: string, query?: RequestOptions['query'], signal?: AbortSignal): Promise<Blob> {
  const url = buildUrl(path, query);
  const run = async (sig: AbortSignal) => {
    const res = await fetch(url, { credentials: 'include', signal: sig });
    if (!res.ok) throw new ApiError(res.status, await toProblem(res));
    return res.blob();
  };
  return perfSettings().dedupeGet ? sharedGet(`blob\n${requestScopeKey()}\n${url}`, run, signal) : run(signal ?? new AbortController().signal);
}

/** POST a JSON body and return the file answered as a Blob (an in-page preview of a report PDF, contract 0.15.8405). Nothing is downloaded. */
export async function postBlob(path: string, body: unknown): Promise<Blob> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(buildUrl(path, undefined), { method: 'POST', headers, credentials: 'include', body: JSON.stringify(body ?? {}) , signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new ApiError(res.status, await toProblem(res));
  return res.blob();
}

/** POST a JSON body and hand the file answered (a report PDF) to the browser as a download. Returns the file name. */
export async function postDownload(path: string, body: unknown): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(buildUrl(path, undefined), { method: 'POST', headers, credentials: 'include', body: JSON.stringify(body ?? {}) , signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new ApiError(res.status, await toProblem(res));
  const name = parseFilename(res.headers.get('Content-Disposition'));
  const blob = await res.blob();
  if (typeof URL.createObjectURL === 'function') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  return name;
}

/** Fetch a file with the session cookie and hand it to the browser as a download. Returns the file name. */
/** Types the browser may show in a tab without running anything of the file: PDF and raster images. Everything else is downloaded. */
const VIEWABLE_MIME = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/;

/** Opens a stored file in a new tab when its type is safe to show (the blob is typed from the stored type, never from the file); otherwise downloads it. */
export async function viewFile(path: string, mime: string | null | undefined): Promise<string> {
  if (!mime || !VIEWABLE_MIME.test(mime) || typeof URL.createObjectURL !== 'function') return downloadFile(path);
  const res = await fetch(buildUrl(path, undefined), { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, await toProblem(res));
  const url = URL.createObjectURL(new Blob([await res.blob()], { type: mime }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return parseFilename(res.headers.get('Content-Disposition'));
}

/** POST a JSON body and hand the file answer to the browser as a download (for example a one-time
 * generated keystore). Same session cookie, CSRF token and step-up retry as `request`; returns the
 * file name and the response headers so the caller can read metadata such as a certificate fingerprint. */
export async function postBlobDownload(
  path: string,
  opts: RequestOptions & { fallbackFilename?: string } = {},
  retried = false,
): Promise<{ filename: string; headers: Headers }> {
  const headers: Record<string, string> = { Accept: 'application/octet-stream' };
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (opts.version !== undefined) headers['If-Match'] = `"${opts.version}"`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  Object.assign(headers, opts.headers);
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(buildUrl(path, opts.query), {
    method: 'POST',
    headers,
    credentials: 'include',
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    signal: opts.signal,
  });
  if (!res.ok) {
    const problem = await toProblem(res);
    if (res.status === 401 && problem.code === 'step_up_required' && stepUpHandler && !retried) {
      pendingStepUp ??= stepUpHandler(problem).finally(() => { pendingStepUp = null; });
      if (await pendingStepUp) return postBlobDownload(path, opts, true);
    }
    if (res.status === 403 && problem.code === 'password_change_required') passwordChangeHandler?.();
    throw new ApiError(res.status, problem);
  }
  const parsed = parseFilename(res.headers.get('Content-Disposition'));
  const filename = parsed === 'download' && opts.fallbackFilename ? opts.fallbackFilename : parsed;
  const blob = await res.blob();
  if (typeof URL.createObjectURL === 'function') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  return { filename, headers: res.headers };
}

export async function downloadFile(path: string, query?: RequestOptions['query'], retried = false): Promise<string> {
  const res = await fetch(buildUrl(path, query), { credentials: 'include' });
  if (!res.ok) {
    const problem = await toProblem(res);
    // a download behind a step-up (the archive of a data reset): the same one-time step-up as any request, then once more
    if (res.status === 401 && problem.code === 'step_up_required' && stepUpHandler && !retried) {
      pendingStepUp ??= stepUpHandler(problem).finally(() => { pendingStepUp = null; });
      if (await pendingStepUp) return downloadFile(path, query, true);
    }
    throw new ApiError(res.status, problem);
  }
  const name = parseFilename(res.headers.get('Content-Disposition'));
  const blob = await res.blob();
  if (typeof URL.createObjectURL === 'function') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  return name;
}
