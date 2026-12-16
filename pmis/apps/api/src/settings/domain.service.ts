import { Injectable, Optional } from '@nestjs/common';
import { DbService } from '../db/db.service';

/** The neutral problem-type base, used when no domain is configured and no request host is known. example.invalid never resolves (RFC 2606). */
export const NEUTRAL_PROBLEM_BASE = 'https://example.invalid/problems/';

const CACHE_MS = 60_000;
const DOMAIN_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/**
 * The domain of this installation (contract 0.15.9615, setting system.domain, Settings > Data > System values).
 * The API problem-type base and the maintenance answer read it from here. Empty (the default) means unset: the address the browser used applies.
 * The value is cached for a minute and read best-effort: a database failure never fails a request, it only falls back.
 */
@Injectable()
export class DomainService {
  private cached: { at: number; domain: string | null } = { at: 0, domain: null };
  private loading: Promise<void> | null = null;

  constructor(@Optional() private readonly db?: DbService) {}

  /** Refresh the cached domain when it is stale (at most one read in flight, at most one attempt a minute). Never throws. */
  refresh(): Promise<void> {
    if (this.loading) return this.loading;
    if (this.cached.at > 0 && Date.now() - this.cached.at < CACHE_MS) return Promise.resolve();
    if (!this.db) return Promise.resolve();
    this.loading = (async () => {
      try {
        const rows = await this.db!.client.$queryRaw<{ value: unknown }[]>`SELECT value FROM settings WHERE key = 'system.domain'`;
        const v = rows[0]?.value;
        const domain = typeof v === 'string' ? v.trim().toLowerCase() : '';
        this.cached = { at: Date.now(), domain: domain !== '' && DOMAIN_RE.test(domain) ? domain : null };
      } catch {
        // the database is down or not migrated: keep the last value, do not retry for a minute
        this.cached = { at: Date.now(), domain: this.cached.domain };
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /** The configured domain from the cache (null when unset or not yet loaded). */
  get cachedDomain(): string | null {
    return this.cached.domain;
  }

  /**
   * The problem-type base for an error response: the configured domain, else the request host (a bare hostname, no port),
   * else a neutral placeholder. Never a hardcoded company domain.
   */
  base(host?: string | null): string {
    if (this.cached.domain) return `https://${this.cached.domain}/problems/`;
    const h = (host ?? '').trim().toLowerCase();
    if (h !== '' && DOMAIN_RE.test(h)) return `https://${h}/problems/`;
    return NEUTRAL_PROBLEM_BASE;
  }

  /** The problem-type base for a request: refreshes the cache first, then the configured domain, the request host, or the neutral placeholder. */
  async baseForRequest(host?: string | null): Promise<string> {
    await this.refresh();
    return this.base(host);
  }
}
