/** Support tickets: a short id for every client error, so a report and the error line in a console or log can be matched. Kept for this tab only. */
const KEY = 'pmis.lastClientError';

export interface ClientErrorInfo { id: string; message: string; at: string }

export function newClientErrorId(): string {
  const b = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b); else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return `E-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function rememberClientError(message: string, id = newClientErrorId()): ClientErrorInfo {
  const info = { id, message: message.slice(0, 300), at: new Date().toISOString() };
  try { sessionStorage.setItem(KEY, JSON.stringify(info)); } catch { /* storage may be blocked: the id is still shown on the screen */ }
  return info;
}

export function lastClientError(): ClientErrorInfo | null {
  try {
    const s = sessionStorage.getItem(KEY);
    return s ? (JSON.parse(s) as ClientErrorInfo) : null;
  } catch { return null; }
}

/** Uncaught errors and rejected promises get an id too (the last one is offered when a report is opened). Installed once. */
let installed = false;
export function installClientErrorCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => { rememberClientError(e.message || 'Script error'); });
  window.addEventListener('unhandledrejection', (e) => { rememberClientError(e.reason instanceof Error ? e.reason.message : String(e.reason ?? 'Unhandled rejection')); });
}

/** A screenshot made small in the browser: JPEG, at most `maxBytes`, longest side at most `maxSide`. */
export async function shrinkImage(file: File, maxBytes = 550_000, maxSide = 1400): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  let side = maxSide, q = 0.8;
  for (let i = 0; i < 8; i++) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= maxBytes) return blob;
    q = Math.max(0.4, q - 0.1); side = Math.round(side * 0.8);
  }
  throw new Error('image_too_large');
}
