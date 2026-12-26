import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { applyContext, jobContext } from '../common/context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';

/**
 * Call-invitation delivery drain (99956): every 15 s the signed calls_delivery
 * job delivers due connect_call_deliveries rows into the central notifications
 * unit (IDs-only payload), which wakes web and the Connect Mobile push sender.
 * Retry/backoff/dead-letter/expire live in call_delivery_drain; this service is
 * only the clock. Runs only when JOBS_ENABLED is on, and the drain itself
 * expires rows while calls.features is off (off by default), so nothing rings
 * until an admin enables calls.
 */
const EVERY_MS = 15_000;
const BATCH = 50;

@Injectable()
export class CallsDeliveryService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('CallsDelivery');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly door: DbDoorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => {
      void this.drain().catch((e: unknown) =>
        this.log.warn(`call delivery drain failed: ${e instanceof Error ? e.message : 'error'}`));
    }, EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One drain pass; returns the sent/retry/dead_letter/expired counts. */
  async drain(): Promise<{ sent: number; retry: number; dead_letter: number; expired: number }> {
    if (this.busy) return { sent: 0, retry: 0, dead_letter: 0, expired: 0 };
    this.busy = true;
    try {
      return await this.door.ownTransactionDoorR<{ sent: number; retry: number; dead_letter: number; expired: number }>(
        async (tx) => { await applyContext(tx, jobContext('calls_delivery')); },
        Prisma.sql`SELECT call_delivery_drain(${BATCH}::int) AS r`);
    } finally {
      this.busy = false;
    }
  }
}
