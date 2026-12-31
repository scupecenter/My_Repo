import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Client as PgClient } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/config';

/** CORE-16: cache groups carried by the cache_invalidate NOTIFY channel. */
export const CACHE_BUS_GROUPS = ['settings', 'users', 'roles', 'permissions'] as const;
export type CacheBusGroup = (typeof CACHE_BUS_GROUPS)[number];
export function isCacheBusGroup(v: string): v is CacheBusGroup {
  return (CACHE_BUS_GROUPS as readonly string[]).includes(v);
}
type ClearFn = () => void;

/**
 * One CacheBus per process (CORE-16): a dedicated LISTEN connection on
 * cache_invalidate (pattern of trust-conditional.service.ts seal listener)
 * dispatches each group to every cache registered for it, so a setting,
 * user, role or permission change in any process clears the matching
 * in-process caches in every process within the NOTIFY round trip.
 * The 30 s stamp poll in ArchitectureOpsService stays as fallback.
 */
@Injectable()
export class CacheBusService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('cache-bus');
  private readonly clears = new Map<CacheBusGroup, Set<ClearFn>>();
  private listener: PgClient | undefined;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private listening = false;
  private events = 0;
  private lastGroup: string | null = null;
  private lastEventAt: string | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  register(group: CacheBusGroup, clear: ClearFn): void {
    let set = this.clears.get(group);
    if (!set) { set = new Set(); this.clears.set(group, set); }
    set.add(clear);
  }

  /** Clears every cache registered for the group; returns how many ran. */
  dispatch(group: string): number {
    if (!isCacheBusGroup(group)) return 0;
    this.events += 1;
    this.lastGroup = group;
    this.lastEventAt = new Date().toISOString();
    let ran = 0;
    for (const clear of this.clears.get(group) ?? []) {
      try { clear(); ran += 1; } catch (e) {
        this.log.error(`cache clear failed group=${group}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return ran;
  }

  status(): Record<string, unknown> {
    const groups: Record<string, number> = {};
    for (const g of CACHE_BUS_GROUPS) groups[g] = this.clears.get(g)?.size ?? 0;
    return {
      channel: 'cache_invalidate', listening: this.listening, groups,
      events: this.events, last_group: this.lastGroup, last_event_at: this.lastEventAt,
    };
  }

  onModuleInit(): void {
    void this.listen().catch((e: unknown) => {
      this.log.error(`cache bus listen failed: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.listener) await this.listener.end().catch((e: unknown) => { this.log.error(`cache bus listener close failed: ${e instanceof Error ? e.message : String(e)}`); });
    this.listener = undefined;
    this.listening = false;
  }

  private async listen(attempt = 0): Promise<void> {
    if (this.stopped) return;
    try {
      const client = new PgClient({ connectionString: this.config.databaseUrl });
      this.listener = client;
      client.on('notification', (msg) => {
        if (msg.channel === 'cache_invalidate' && msg.payload) this.dispatch(msg.payload);
      });
      let reconnecting = false;
      const reconnect = () => {
        if (reconnecting) return;
        reconnecting = true;
        this.listening = false;
        if (this.listener === client) this.listener = undefined;
        if (this.stopped) return;
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
        this.reconnectTimer = setTimeout(() => { void this.listen(attempt + 1).catch((e: unknown) => { this.log.error(`cache bus reconnect failed: ${e instanceof Error ? e.message : String(e)}`); }); }, delay);
        this.reconnectTimer.unref?.();
      };
      client.on('error', reconnect);
      client.on('end', reconnect);
      await client.connect();
      await client.query('LISTEN cache_invalidate');
      this.listening = true;
    } catch (e) {
      this.listener = undefined;
      this.listening = false;
      this.log.error(`cache bus connect failed: ${e instanceof Error ? e.message : String(e)}`);
      if (!this.stopped) {
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
        this.reconnectTimer = setTimeout(() => { void this.listen(attempt + 1).catch((e: unknown) => { this.log.error(`cache bus reconnect failed: ${e instanceof Error ? e.message : String(e)}`); }); }, delay);
        this.reconnectTimer.unref?.();
      }
    }
  }
}
