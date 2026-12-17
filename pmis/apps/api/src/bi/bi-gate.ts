import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';

/**
 * The one BI feed gate/audit pair (jscpd wave 3): every BI read first
 * passes bi_feed_gate() and writes one audit row, exactly as the JSON
 * feed and the OData layer each did inline. The JSON feed also passes
 * the token id; the OData layer passes none.
 */
export abstract class BiGateService {
  protected constructor(protected readonly db: DbService) {}

  protected async gate(): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ cap: number }[]>(Prisma.sql`SELECT bi_feed_gate() AS cap`);
    return Number(rows[0]?.cap ?? 0);
  }

  protected async auditRead(dataset: string, rows: number, page: number, tokenId?: string | null): Promise<void> {
    if (tokenId === undefined) {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT bi_feed_audit_read(${dataset}::text, ${rows}::integer, ${page}::integer)`);
    } else {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT bi_feed_audit_read(${dataset}::text, ${rows}::integer, ${page}::integer, ${tokenId}::uuid)`);
    }
  }
}
