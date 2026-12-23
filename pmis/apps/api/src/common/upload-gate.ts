/**
 * ARCH46-24 (12624): the one in-flight budget for large request bodies (file uploads and the AI image JSON doors).
 *
 * Before this, every upload was buffered whole in process memory (multer memory storage, up to 200 MB a file) and the
 * AI doors buffered up to 56 MB of base64 JSON, with no limit on how many ran at once: a handful of concurrent large
 * requests could exhaust the process memory and take the whole system down. Uploads now stream to a private temp
 * file (streaming-upload.ts) and this gate bounds how many large bodies are in flight at once and how many declared
 * bytes they may hold together. Both numbers are settings (Settings > Data > Files and exports limits); 0 removes
 * that dimension of the limit without switching any feature off. A request that does not fit is refused before its
 * body is read, with a clear 429, instead of being buffered until the process dies.
 *
 * Pure logic, no imports: the interceptor and the app factory share one instance per concern.
 */
export interface GateLimits {
  /** Most large bodies in flight at once; 0 = no concurrency limit. */
  maxConcurrent: number;
  /** Most declared bytes in flight together; 0 = no aggregate limit. */
  maxInflightBytes: number;
}

export type GateRefusal = 'concurrent_limit' | 'inflight_limit';

export class InflightGate {
  private active = 0;
  private bytes = 0;

  /** Live readings, for tests and diagnostics. */
  get inFlight(): { active: number; bytes: number } {
    return { active: this.active, bytes: this.bytes };
  }

  /**
   * Takes one slot for a body of `declaredBytes` (the Content-Length when the client sent one, otherwise the cap
   * that will bound the body, so an undeclared body still counts against the budget). Returns the release function,
   * or the reason the request must be refused before its body is read. Release is idempotent.
   */
  tryAcquire(declaredBytes: number, limits: GateLimits): { release: () => void } | { refusal: GateRefusal } {
    const declared = Number.isFinite(declaredBytes) && declaredBytes > 0 ? Math.floor(declaredBytes) : 0;
    if (limits.maxConcurrent > 0 && this.active >= limits.maxConcurrent) return { refusal: 'concurrent_limit' };
    if (limits.maxInflightBytes > 0 && this.bytes + declared > limits.maxInflightBytes) return { refusal: 'inflight_limit' };
    this.active += 1;
    this.bytes += declared;
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.active = Math.max(0, this.active - 1);
        this.bytes = Math.max(0, this.bytes - declared);
      },
    };
  }
}

/** The shared gate for multipart file uploads (every streaming upload route). */
export const uploadGate = new InflightGate();
/** The shared gate for the large AI JSON doors (document reading, visual inspection). */
export const aiBodyGate = new InflightGate();

/**
 * The effective per-file cap in bytes: the route's own feature cap and the admin's global upload cap
 * (files.limits upload_max_mb; 0 = the admin removed the global cap), whichever is smaller. `null` means no cap:
 * the file still streams to disk under the gate, so removing the cap never puts the bytes back in memory.
 */
export function effectiveCapBytes(routeCapBytes: number | null, globalCapMb: number): number | null {
  const global = globalCapMb > 0 ? globalCapMb * 1024 * 1024 : null;
  if (routeCapBytes === null) return global;
  if (global === null) return routeCapBytes;
  return Math.min(routeCapBytes, global);
}

/** True when a declared Content-Length already proves the body is over the cap, so it can be refused unread. */
export function declaredOverCap(contentLength: string | undefined, capBytes: number | null): boolean {
  if (capBytes === null || contentLength === undefined) return false;
  const n = Number(contentLength);
  return Number.isFinite(n) && n > capBytes + 64 * 1024; // multipart framing and fields ride along with the file
}
